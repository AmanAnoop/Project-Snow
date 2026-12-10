self.addEventListener("push", (event) => {
  let data = { title: "TouseOS", body: "You have a new notification", url: "/notifications" };
  try {
    if (event.data) data = { ...data, ...event.data.json() };
  } catch {
    /* use defaults */
  }
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      data: { url: data.url ?? "/notifications" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const raw = event.notification.data?.url;
  // In-app paths only: never open an absolute or script URL from a push payload.
  const url = typeof raw === "string" && /^\/[^/\\]/.test(raw) ? raw : "/notifications";
  event.waitUntil(clients.openWindow(url));
});
