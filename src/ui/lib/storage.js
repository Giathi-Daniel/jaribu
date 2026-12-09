/** localStorage can be missing or throw (private mode, blocked storage); the app must still work. */
export function readLocal(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeLocal(key, value) {
  try {
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* storage unavailable: keep going without persistence */
  }
}

export function readLocalJson(key) {
  try {
    return JSON.parse(readLocal(key) ?? 'null');
  } catch {
    return null;
  }
}

export const writeLocalJson = (key, value) => writeLocal(key, value == null ? null : JSON.stringify(value));
