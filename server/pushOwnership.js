// Notification jobs can outlive a login, especially delayed reminders.
// Re-check the source of truth once per batch, never a cached profile.
async function currentRecipients(db, rows, parseDevices) {
  const names = [...new Set(rows.map(row => row.username))];
  const { data, error } = await db.from("users").select("username,userType,disabled").in("username", names);
  if (error || !Array.isArray(data)) throw error || new Error("Push ownership unavailable");
  const owners = new Map();
  for (const user of data) {
    if (String(user.disabled) === "true") continue;
    owners.set(user.username, new Set(parseDevices(user.userType).map(device => device?.token)));
  }
  return rows.filter(row => {
    if (owners.get(row.username)?.has(row.token)) return true;
    row.status = "dead_token";
    row.lastError = "No longer registered for this account";
    return false;
  });
}

// Writers append to the user row. The badge and Activity must cover the same window.
function recentNotifications(notifications, limit, countOnly) {
  const recent = notifications.slice(-limit).filter(Boolean);
  return countOnly ? { unreadCount: recent.filter(n => !n.read).length } : recent.reverse();
}

// Scheduled catch-up should produce at most one alert per registered device.
// A single unread item retains its deep link. A digest opens Activity.
function reminders(user, devices) {
  if (String(user.disabled) === "true" || !Array.isArray(user.notifications)) return [];
  const unread = user.notifications.filter(n => n && !n.read);
  if (!unread.length) return [];
  const single = unread.length === 1 ? unread[0] : null;
  const data = single ? { ...single.data, notificationId: single.id } : {};
  data.recipientUsername = user.username;
  return [...new Set(devices.filter(Boolean))].map(token => ({
    username: user.username,
    token,
    message: {
      to: token, sound: "default", channelId: "messages",
      title: single?.title || "Textmob",
      body: single ? single.message || single.body || "You have a notification"
        : `You have ${unread.length} unread notifications`,
      data,
    },
  }));
}

module.exports = { currentRecipients, recentNotifications, reminders };
