import { useCallback, useEffect, useRef, useState } from 'react'
import { allowBrowserPopups, popupPermission } from '../../system-connectivity/browser-notifications'

export function useTechnicalNotifications(enabled: boolean, setEnabled: (enabled: boolean) => void) {
  const [notificationBusy, setBusy] = useState(false)
  const [notificationError, setError] = useState('')
  const request = useRef(0)
  const open = useRef(new Set<Notification>())
  const closeNotifications = useCallback(() => {
    for (const notification of open.current) notification.close()
    open.current.clear()
  }, [])
  useEffect(() => {
    if (!enabled) closeNotifications()
  }, [closeNotifications, enabled])
  useEffect(() => () => { request.current++; closeNotifications() }, [closeNotifications])

  const setNotifyOnCross = useCallback(async (next: boolean) => {
    const attempt = ++request.current
    setError('')
    if (!next) {
      setBusy(false)
      setEnabled(false)
      return
    }
    setBusy(true)
    try {
      await allowBrowserPopups()
      if (attempt === request.current) setEnabled(true)
    } catch (error) {
      if (attempt === request.current) setError(error instanceof Error ? error.message : 'Could not enable desktop notifications.')
    } finally {
      if (attempt === request.current) setBusy(false)
    }
  }, [setEnabled])

  const notify = useCallback((title: string, body: string, tag: string) => {
    if (popupPermission() !== 'granted') {
      setError('Allow desktop notifications for this site in your browser settings.')
      return
    }
    try {
      const notification = new window.Notification(title, { body, tag, silent: true })
      const active = open.current
      active.add(notification)
      setError('')
      notification.onclose = () => active.delete(notification)
      notification.onerror = () => {
        if (active.delete(notification)) setError('Could not show the desktop notification. Check your browser and system settings.')
      }
      notification.onclick = event => {
        event.preventDefault()
        window.focus()
        notification.close()
      }
      if (active.size > 12) {
        const oldest = active.values().next().value!
        active.delete(oldest)
        oldest.close()
      }
    } catch {
      setError('Could not show the desktop notification. Check your browser and system settings.')
    }
  }, [])

  return { notificationBusy, notificationError, setNotifyOnCross, notify }
}
