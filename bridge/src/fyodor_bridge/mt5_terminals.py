from dataclasses import replace
from hashlib import sha256
from itertools import count
from pathlib import Path
from threading import RLock

from .currency_indices import SERVER
from .mt5_process import running_terminals
from .mt5_worker import Mt5Worker
from .runtime_activity import HeartbeatRegistry, utc_milliseconds


class Mt5Terminals:
    def __init__(self, settings, activity, strategy_path):
        self.settings = settings
        self.activity = activity
        self.strategy_path = strategy_path
        self.workers: dict[str, Mt5Worker] = {}
        self.operations: dict[str, HeartbeatRegistry] = {}
        self.last_accounts: dict[str, str] = {}
        self.generations = count(utc_milliseconds())
        self.lock = RLock()
        self.discovering = False
        self.preferred = self.terminal_id(str(Path(settings.mt5_terminal_path).resolve())) if settings.mt5_terminal_path else None

    @staticmethod
    def terminal_id(path):
        return sha256(path.casefold().encode()).hexdigest()[:24]

    def start(self):
        with self.lock:
            self.discovering = True
        self.discover()

    def discover(self):
        paths = [terminal.executable for terminal in running_terminals()]
        if self.settings.mt5_terminal_path:
            paths.append(str(Path(self.settings.mt5_terminal_path).resolve()))
        with self.lock:
            if not self.discovering:
                return
            for path in paths:
                terminal_id = self.terminal_id(path)
                if terminal_id in self.workers:
                    continue
                worker = Mt5Worker(replace(self.settings, mt5_terminal_path=path), self.activity,
                                   strategy_path=self.strategy_path, next_generation=self.generations.__next__)
                self.workers[terminal_id] = worker
                self.operations[terminal_id] = HeartbeatRegistry()
                worker.start()

    def snapshots(self):
        with self.lock:
            terminals = []
            for terminal_id, worker in self.workers.items():
                status = worker.snapshot()
                if status["account_server"]:
                    self.last_accounts[terminal_id] = status["account_server"]
                label = self.last_accounts.get(terminal_id) or Path(worker.terminal_path).parent.name or "MT5"
                terminals.append({"id": terminal_id, "label": label, **status})
            return terminals

    def default_id(self, terminals=None):
        if self.preferred:
            return self.preferred
        terminals = self.snapshots() if terminals is None else terminals
        preferred = next((row for row in terminals if row["connected"] and row["account_server"] == SERVER), None)
        selected = preferred or next((row for row in terminals if row["connected"]), None) or next(iter(terminals), None)
        return selected["id"] if selected else None

    def stop(self):
        with self.lock:
            self.discovering = False
            workers = list(self.workers.values())
            self.workers.clear()
            self.operations.clear()
            self.last_accounts.clear()
        for worker in workers:
            worker.stop()
