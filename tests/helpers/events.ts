export function createClick(isTrusted: boolean) {
  const event: Pick<MouseEvent, 'isTrusted'> = { isTrusted }

  return event as MouseEvent
}

export function createEscapeKeyDown() {
  const event = new Event('keydown', { cancelable: true })
  const key: Pick<KeyboardEvent, 'key' | 'code'> = {
    key: 'Escape',
    code: 'Escape',
  }

  return Object.assign(event, key) as KeyboardEvent
}
