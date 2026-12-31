// What the map answers when it does not register a file: `detail` of a refused POST /api/register-url, in words.
// Pure: no state, no DOM.

export function registerRefusal(detail, status) {
  const error = detail && detail.error;
  if (error === 'name_taken') {
    if (detail.review === 'pending') return { waiting: true, text: 'This name is already on the map. Maps of Making checks that it is yours before this file replaces it. Nothing more to do here.' };
    if (detail.review === 'refused') return { waiting: false, text: 'This name is already on the map, and Maps of Making could not confirm that it is yours.' };
    return { waiting: false, text: 'This name is already on the map, from another address.' };
  }
  return { waiting: false, text: `Registration failed: ${error || `HTTP ${status}`}` };
}
