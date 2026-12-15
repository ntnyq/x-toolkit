// A private channel keeps the Blob out of Chrome's JSON runtime messages.
navigator.serviceWorker.addEventListener('message', event => {
  const [port] = event.ports

  if (
    !port
    || !(event.source instanceof ServiceWorker)
    || event.origin !== location.origin
    || !(event.data instanceof Blob)
  ) {
    return
  }

  const url = URL.createObjectURL(event.data)

  port.addEventListener(
    'message',
    () => {
      URL.revokeObjectURL(url)
      port.close()
    },
    { once: true },
  )
  port.start()
  port.postMessage(url)
})
