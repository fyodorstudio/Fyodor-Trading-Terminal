//+------------------------------------------------------------------+
//| FyodorCalendarPublisherV2.mq5                                      |
//| Read-only MT5 economic-calendar publisher for the local bridge.  |
//+------------------------------------------------------------------+
#property strict
#property version   "2.06"
#property description "Publisher v2.0.6: live calendar and resumable backfill for the configured primary."
#property description "This EA contains no order or position functions."

input string BridgeUrl = "http://127.0.0.1:8001/api/v1/calendar/ingest";
input int SnapshotDaysBack = 30;
input int SnapshotDaysAhead = 60;
input int PollSeconds = 1;
input int HeartbeatSeconds = 10;
input int RetrySeconds = 5;
input int RequestTimeoutMilliseconds = 2500;
input int EventsPerChunk = 100;
input string StorageUrl = "http://127.0.0.1:8002/api/v1";
input bool EnableAutomaticBackfill = true;
input int BackfillPollSeconds = 5;
input string PublisherKey = ""; // Optional stable name configured identically in the two local services.

const int MetadataRetrySeconds = 60;

struct MissingCalendarEvent
  {
   ulong id;
   datetime latest_time;
  };

ulong g_change_id = 0;
bool g_change_id_ready = false;
bool g_snapshot_ready = false;
bool g_publisher_standby = false;
bool g_reports_missing_event_ids = false;
uint g_snapshot_sequence = 0;
datetime g_last_heartbeat_attempt = 0;
datetime g_last_snapshot_attempt = 0;
datetime g_next_metadata_retry = 0;
string g_instance_id = "";
uint g_last_request_duration_ms = 0;
MissingCalendarEvent g_missing_events[];

string JsonEscape(string value)
  {
   StringReplace(value,"\\","\\\\");
   StringReplace(value,"\"","\\\"");
   StringReplace(value,"\r","\\r");
   StringReplace(value,"\n","\\n");
   StringReplace(value,"\t","\\t");
   return value;
  }

string JsonString(const string value)
  {
   return "\""+JsonEscape(value)+"\"";
  }

string ULongString(const ulong value)
  {
   return StringFormat("%I64u",value);
  }

string ImportanceName(const ENUM_CALENDAR_EVENT_IMPORTANCE importance)
  {
   if(importance==CALENDAR_IMPORTANCE_LOW) return "low";
   if(importance==CALENDAR_IMPORTANCE_MODERATE) return "medium";
   if(importance==CALENDAR_IMPORTANCE_HIGH) return "high";
   return "none";
  }

string ImpactName(const ENUM_CALENDAR_EVENT_IMPACT impact)
  {
   if(impact==CALENDAR_IMPACT_POSITIVE) return "positive";
   if(impact==CALENDAR_IMPACT_NEGATIVE) return "negative";
   return "none";
  }

string OptionalCalendarNumber(const bool available,const double value,const uint digits)
  {
   if(!available) return "null";
   return DoubleToString(value,(int)MathMin(digits,8));
  }

long ServerUtcOffsetSeconds()
  {
   return (long)TimeTradeServer()-(long)TimeGMT();
  }

string EnvelopePrefix(const string kind,const string change_id,const datetime server_now)
  {
   datetime window_from=server_now-(datetime)(SnapshotDaysBack*86400);
   datetime window_to=server_now+(datetime)(SnapshotDaysAhead*86400);
   return "{"
          "\"protocol_version\":1,"
          "\"kind\":"+JsonString(kind)+","
          "\"instance_id\":"+JsonString(g_instance_id)+","
          "\"source_id\":"+JsonString(AccountInfoString(ACCOUNT_SERVER))+","
          "\"publisher_key\":"+(PublisherKey=="" ? "null" : JsonString(PublisherKey))+","
          "\"sent_at_local_seconds\":"+IntegerToString((long)TimeLocal())+","
          "\"server_time_seconds\":"+IntegerToString((long)server_now)+","
          "\"gmt_time_seconds\":"+IntegerToString((long)TimeGMT())+","
          "\"server_utc_offset_seconds\":"+IntegerToString(ServerUtcOffsetSeconds())+","
          "\"window_from_server_seconds\":"+IntegerToString((long)window_from)+","
          "\"window_to_server_seconds\":"+IntegerToString((long)window_to)+","
          "\"previous_request_duration_ms\":"+IntegerToString((long)g_last_request_duration_ms)+","
          "\"change_id\":"+JsonString(change_id)+",";
  }

int CalendarValueJson(const MqlCalendarValue &value,string &json,const bool for_storage=false)
  {
   MqlCalendarEvent event;
   ResetLastError();
   if(!CachedEvent(value.event_id,event))
     {
      int error=GetLastError();
      if(error!=ERR_CALENDAR_NO_DATA)
         PrintFormat("Fyodor calendar: CalendarEventById(%s) failed: %d",ULongString(value.event_id),error);
      return error!=0 ? error : ERR_INTERNAL_ERROR;
     }

   MqlCalendarCountry country;
   ResetLastError();
   if(!CachedCountry(event.country_id,country))
     {
      int error=GetLastError();
      if(error!=ERR_CALENDAR_NO_DATA)
         PrintFormat("Fyodor calendar: CalendarCountryById(%s) failed: %d",ULongString(event.country_id),error);
      return error!=0 ? error : ERR_INTERNAL_ERROR;
     }

   json="{"
        "\"value_id\":"+JsonString(ULongString(value.id))+","
        "\"event_id\":"+JsonString(ULongString(value.event_id))+","
        "\"server_time_seconds\":"+IntegerToString((long)value.time)+","
        "\"period_seconds\":"+IntegerToString((long)value.period)+","
        "\"revision\":"+IntegerToString(value.revision)+","
        "\"currency\":"+JsonString(country.currency)+","
        "\"country_code\":"+JsonString(country.code)+","
        "\"country_name\":"+JsonString(country.name)+","
        "\"name\":"+JsonString(event.name)+","
        "\"event_code\":"+JsonString(event.event_code)+","
        "\"importance\":"+JsonString(ImportanceName(event.importance))+","
        "\"unit\":"+IntegerToString((int)event.unit)+","
        "\"multiplier\":"+IntegerToString((int)event.multiplier)+","
        "\"digits\":"+IntegerToString((int)event.digits)+","
        "\"time_mode\":"+IntegerToString((int)event.time_mode)+","
        "\"impact\":"+JsonString(ImpactName(value.impact_type))+","
        "\"actual\":"+OptionalCalendarNumber(value.HasActualValue(),value.GetActualValue(),event.digits)+","
        "\"forecast\":"+OptionalCalendarNumber(value.HasForecastValue(),value.GetForecastValue(),event.digits)+","
        "\"previous\":"+OptionalCalendarNumber(value.HasPreviousValue(),value.GetPreviousValue(),event.digits)+","
        "\"revised_previous\":"+OptionalCalendarNumber(value.HasRevisedValue(),value.GetRevisedValue(),event.digits)
        +(for_storage ? RawValuesJson(value) : "")+"}";
   return 0;
  }

bool PostJson(const string json)
  {
   char request[];
   char response[];
   string response_headers;
   int copied=StringToCharArray(json,request,0,WHOLE_ARRAY,CP_UTF8);
   if(copied>0) ArrayResize(request,copied-1);
   string headers="Content-Type: application/json\r\nX-Fyodor-Calendar-Protocol: 1\r\n";
   uint request_started=GetTickCount();
   ResetLastError();
   int status=WebRequest("POST",BridgeUrl,headers,RequestTimeoutMilliseconds,request,response,response_headers);
   int error=GetLastError();
   g_last_request_duration_ms=GetTickCount()-request_started;
   int response_bytes=ArraySize(response);
   string response_body=response_bytes>0 ? CharArrayToString(response,0,response_bytes,CP_UTF8) : "";
   if(status==200 && response_bytes>0)
     {
      bool standby=false;
      JsonBoolean(response_body,"standby",standby);
      if(standby)
        {
         if(!g_publisher_standby) Print("Fyodor calendar: standby. Another publisher is configured as primary.");
         g_publisher_standby=true;
         g_change_id_ready=false;
         g_snapshot_ready=false;
         ResetStoragePublisher();
         return false;
        }
      g_publisher_standby=false;
      if(StringFind(response_body,"\"snapshot_required\":true")>=0)
         g_snapshot_ready=false;
      bool supported=false;
      JsonBoolean(response_body,"supports_missing_event_ids",supported);
      g_reports_missing_event_ids=supported;
      return true;
     }
   PrintFormat("Fyodor calendar: bridge WebRequest result %d, MQL error %d, %d bytes in %u ms: %s",
               status,error,response_bytes,g_last_request_duration_ms,response_body);
   return false;
  }

bool PostHeartbeat()
  {
   datetime server_now=TimeTradeServer();
   string json=EnvelopePrefix("heartbeat",ULongString(g_change_id),server_now)+
               "\"snapshot_id\":null,\"chunk_index\":0,\"chunk_count\":1,\"events\":[]}";
   return PostJson(json);
  }

int MissingEventIndex(const MissingCalendarEvent &events[],const ulong id)
  {
   for(int i=0;i<ArraySize(events);i++)
      if(events[i].id==id) return i;
   return -1;
  }

bool RememberMissingEvent(MissingCalendarEvent &events[],const ulong id,const datetime time)
  {
   int index=MissingEventIndex(events,id);
   if(index<0)
     {
      index=ArraySize(events);
      if(ArrayResize(events,index+1)!=index+1) return false;
      events[index].id=id;
      events[index].latest_time=time;
     }
   else if(time>events[index].latest_time) events[index].latest_time=time;
   return true;
  }

string MissingEventIdsJson(const MissingCalendarEvent &events[],const int from=0)
  {
   string json="[";
   for(int i=from;i<ArraySize(events);i++)
     {
      if(i>from) json+=",";
      json+=JsonString(ULongString(events[i].id));
     }
   return json+"]";
  }

bool PostValuesChunk(const string kind,
                     const string snapshot_id,
                     const MqlCalendarValue &values[],
                     const int start_index,
                     const int end_index,
                     const int chunk_index,
                     const int chunk_count,
                     const ulong change_id,
                     const datetime server_now,
                     MissingCalendarEvent &missing[],
                     int &published)
  {
   string json=EnvelopePrefix(kind,ULongString(change_id),server_now);
   if(kind=="snapshot") json+="\"snapshot_id\":"+JsonString(snapshot_id)+",";
   else json+="\"snapshot_id\":null,";
   json+="\"chunk_index\":"+IntegerToString(chunk_index)+",";
   json+="\"chunk_count\":"+IntegerToString(chunk_count)+",\"events\":[";

   datetime window_from=server_now-(datetime)(SnapshotDaysBack*86400);
   datetime window_to=server_now+(datetime)(SnapshotDaysAhead*86400);
   int first_missing=ArraySize(missing);
   bool first=true;
   for(int index=start_index; index<end_index; index++)
     {
      string event_json;
      ulong id=values[index].event_id;
      datetime time=values[index].time;
      int error=MissingEventIndex(missing,id)>=0 ? ERR_CALENDAR_NO_DATA : CalendarValueJson(values[index],event_json);
      if(error==ERR_CALENDAR_NO_DATA)
        {
         if(time>=window_from && time<=window_to && !RememberMissingEvent(missing,id,time)) return false;
         continue;
        }
      if(error!=0) return false;
      if(!first) json+=",";
      json+=event_json;
      first=false;
      published++;
     }
   json+="]";
   if(g_reports_missing_event_ids && ArraySize(missing)>first_missing)
      json+=",\"missing_event_ids\":"+MissingEventIdsJson(missing,first_missing);
   return PostJson(json+"}");
  }

bool InitializeChangeId()
  {
   MqlCalendarValue ignored[];
   ulong candidate=0;
   ResetLastError();
   int received=CalendarValueLast(candidate,ignored);
   int error=GetLastError();
   if(received<0 || error!=0)
     {
      PrintFormat("Fyodor calendar: change ID initialization failed: %d",error);
      return false;
     }
   g_change_id=candidate;
   g_change_id_ready=true;
   PrintFormat("Fyodor calendar: change ID initialized: %s",ULongString(g_change_id));
   return true;
  }

bool PublishSnapshot()
  {
   datetime now=TimeTradeServer();
   datetime from=now-(datetime)(SnapshotDaysBack*86400);
   datetime to=now+(datetime)(SnapshotDaysAhead*86400);
   MqlCalendarValue values[];
   ResetLastError();
   int received=CalendarValueHistory(values,from,to);
   if(received<0)
     {
      PrintFormat("Fyodor calendar: CalendarValueHistory failed: %d",GetLastError());
      return false;
     }

   int chunk_size=(int)MathMax(1,EventsPerChunk);
   int chunk_count=(int)MathMax(1,(received+chunk_size-1)/chunk_size);
   string snapshot_id=g_instance_id+"-"+IntegerToString(++g_snapshot_sequence);
   MissingCalendarEvent missing[];
   int published=0;
   for(int chunk=0; chunk<chunk_count; chunk++)
     {
      int start=chunk*chunk_size;
      int end=(int)MathMin(received,start+chunk_size);
      if(!PostValuesChunk("snapshot",snapshot_id,values,start,end,chunk,chunk_count,g_change_id,now,missing,published))
         return false;
     }
   ArraySwap(g_missing_events,missing);
   g_next_metadata_retry=ArraySize(g_missing_events)>0 ? TimeLocal()+MetadataRetrySeconds : 0;
   PrintFormat("Fyodor calendar: published atomic snapshot with %d of %d values in %d chunks",published,received,chunk_count);
   if(ArraySize(g_missing_events)>0)
      PrintFormat("Fyodor calendar: snapshot missing metadata for event IDs %s (5402)",MissingEventIdsJson(g_missing_events));
   return true;
  }

bool PublishChanges()
  {
   MqlCalendarValue values[];
   ulong candidate=g_change_id;
   ResetLastError();
   int received=CalendarValueLast(candidate,values);
   int error=GetLastError();
   if(received<0 || error!=0)
     {
      PrintFormat("Fyodor calendar: CalendarValueLast failed: %d",error);
      return false;
     }
   if(received==0)
     {
      g_change_id=candidate;
      return true;
     }

   datetime now=TimeTradeServer();
   int chunk_size=(int)MathMax(1,EventsPerChunk);
   int chunk_count=(int)MathMax(1,(received+chunk_size-1)/chunk_size);
   MissingCalendarEvent missing[];
   int published=0;
   for(int chunk=0; chunk<chunk_count; chunk++)
     {
      int start=chunk*chunk_size;
      int end=(int)MathMin(received,start+chunk_size);
      if(!PostValuesChunk("delta","",values,start,end,chunk,chunk_count,candidate,now,missing,published))
         return false;
     }
   for(int i=0;i<ArraySize(missing);i++)
      if(!RememberMissingEvent(g_missing_events,missing[i].id,missing[i].latest_time)) return false;
   if(ArraySize(missing)>0)
     {
      if(g_next_metadata_retry==0) g_next_metadata_retry=TimeLocal()+MetadataRetrySeconds;
      PrintFormat("Fyodor calendar: update missing metadata for event IDs %s (5402)",MissingEventIdsJson(missing));
     }
   g_change_id=candidate;
   PrintFormat("Fyodor calendar: published %d of %d changed values",published,received);
   return true;
  }

void RetryMissingMetadata(const datetime now)
  {
   if(g_next_metadata_retry==0 || now<g_next_metadata_retry) return;
   g_next_metadata_retry=now+MetadataRetrySeconds;
   datetime window_from=TimeTradeServer()-(datetime)(SnapshotDaysBack*86400);
   for(int i=0;i<ArraySize(g_missing_events);i++)
     {
      MqlCalendarEvent event;
      MqlCalendarCountry country;
      // Refresh the snapshot only when it can recover rows or retire an expired gap.
      if(g_missing_events[i].latest_time>=window_from &&
         !(CachedEvent(g_missing_events[i].id,event) && CachedCountry(event.country_id,country))) continue;
      if(PublishSnapshot()) g_snapshot_ready=true;
      return;
     }
  }

int OnInit()
  {
   if(SnapshotDaysBack<0 || SnapshotDaysAhead<0 || SnapshotDaysBack+SnapshotDaysAhead<1 ||
      PollSeconds<1 || HeartbeatSeconds<1 || RetrySeconds<1 || BackfillPollSeconds<1 || EventsPerChunk<1 || EventsPerChunk>250 || StringLen(StorageUrl)==0)
     {
      Print("Fyodor calendar: invalid timer or chunk input");
      return INIT_PARAMETERS_INCORRECT;
     }
   g_change_id=0;
   g_change_id_ready=false;
   g_snapshot_ready=false;
   g_publisher_standby=false;
   g_reports_missing_event_ids=false;
   g_snapshot_sequence=0;
   g_last_heartbeat_attempt=0;
   g_last_snapshot_attempt=0;
   g_next_metadata_retry=0;
   g_last_request_duration_ms=0;
   ArrayFree(g_missing_events);
   ResetStoragePublisher();
   g_instance_id=StringFormat("%I64d",AccountInfoInteger(ACCOUNT_LOGIN))+"-"+
                 StringFormat("%I64d",ChartID())+"-"+IntegerToString((long)TimeLocal())+"-"+ULongString(GetTickCount64());
   if(!EventSetTimer(PollSeconds))
     {
      PrintFormat("Fyodor calendar: EventSetTimer failed: %d",GetLastError());
      return INIT_FAILED;
     }
   Print("Fyodor calendar publisher v2.0.6 initialized.");
   return INIT_SUCCEEDED;
  }

void OnDeinit(const int reason)
  {
   EventKillTimer();
   PrintFormat("Fyodor calendar publisher stopped: reason %d",reason);
  }

void OnTimer()
  {
   if(!TerminalInfoInteger(TERMINAL_CONNECTED) || AccountInfoString(ACCOUNT_SERVER)=="") return;
   datetime now=TimeLocal();

   if(now-g_last_heartbeat_attempt>=HeartbeatSeconds)
     {
      g_last_heartbeat_attempt=now;
      PostHeartbeat();
     }
   if(g_publisher_standby) return;

   if(!g_change_id_ready)
     {
      if(now-g_last_snapshot_attempt<RetrySeconds) return;
      g_last_snapshot_attempt=now;
      InitializeChangeId();
      return;
     }

   if(!g_snapshot_ready)
     {
      if(now-g_last_snapshot_attempt<RetrySeconds) return;
      g_last_snapshot_attempt=now;
      if(PublishSnapshot()) g_snapshot_ready=true;
      return;
     }

   if(PublishChanges() && g_snapshot_ready)
     {
      RetryMissingMetadata(now);
      if(g_snapshot_ready) BackfillStep();
     }
  }


#include "FyodorCalendarStorageV2.mqh"
