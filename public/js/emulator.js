// Where a Firebase emulator is ('auth', 'functions'), or null: on this machine
// only, from the Hosting emulator's init.js (the compat pages load it) or the
// address (`?authEmulator=host:port`).

export const isLocal = ['localhost', '127.0.0.1'].includes(window.location.hostname);

export function emulatorHost(name) {
  if (!isLocal) return null;
  const query = new URLSearchParams(window.location.search).get(`${name}Emulator`);
  if (query) return query;
  const found = window.firebaseEmulators && window.firebaseEmulators[name];
  return found ? `${found.host}:${found.port}` : null;
}
