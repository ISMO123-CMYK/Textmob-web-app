const form = document.querySelector('#request')
const button = form.querySelector('button')
const error = document.querySelector('#error')
const result = document.querySelector('#result')
const api = import.meta.env.DEV ? 'http://localhost:5000' : 'https://asilfcismail.onrender.com'
form.hidden = false
fetch(api + '/api/session', {credentials:'include', cache:'no-store'})
  .then(response => response.ok ? response.json() : null)
  .then(session => { if (session && !form.elements.account.value) form.elements.account.value = session.username })
  .catch(() => {})
form.addEventListener('submit', async event => {
  event.preventDefault()
  if (button.disabled) return
  const account = form.elements.account.value.trim().replace(/^@/, '')
  const password = form.elements.password.value
  button.disabled = true
  button.textContent = 'Checking account…'
  error.textContent = ''
  try {
    const response = await fetch(api + '/api/account-deletion', {
      method: 'POST', cache: 'no-store', redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ account, password, confirm: true }),
    })
    const data = await response.json()
    if (!response.ok || !Date.parse(data.scheduledFor)) {
      error.textContent = data.error || 'Could not confirm your request. Please contact support.'
      return
    }
    form.reset()
    form.hidden = true
    result.textContent = 'Your account is disabled. Deletion is scheduled for ' +
      new Date(data.scheduledFor).toLocaleString() + '. Contact support before this date to request cancellation.'
    result.hidden = false
    result.focus()
    try {
      localStorage.removeItem('currentUser')
      const saved = JSON.parse(localStorage.getItem('textmobSavedAccounts') || '[]')
      localStorage.setItem('textmobSavedAccounts', JSON.stringify(saved.filter(a => a.username?.toLowerCase() !== account.toLowerCase())))
    } catch { /* The server has already confirmed the request. */ }
  } catch {
    error.textContent = 'We couldn’t confirm the result. Contact support or try again.'
  } finally {
    form.elements.password.value = ''
    button.disabled = false
    button.textContent = 'Disable and schedule deletion'
  }
})
