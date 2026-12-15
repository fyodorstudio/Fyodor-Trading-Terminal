export function popupPermission(): NotificationPermission | 'unsupported' | 'insecure' {
  if (typeof window.Notification !== 'function') return 'unsupported'
  if (!window.isSecureContext) return 'insecure'
  return window.Notification.permission
}

export async function allowBrowserPopups() {
  const permission = popupPermission()
  if (permission === 'unsupported') throw Error('This browser does not support desktop popups.')
  if (permission === 'insecure') throw Error('Open the terminal on http://localhost or HTTPS to enable popups.')
  if (permission === 'denied') throw Error('Notifications are blocked. Allow them in this site’s browser settings, then try again.')
  if (permission !== 'granted' && await window.Notification.requestPermission() !== 'granted') {
    throw Error('Notifications were not allowed. You can enable popups again whenever you want.')
  }
}
