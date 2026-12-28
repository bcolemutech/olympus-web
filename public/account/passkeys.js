// The passkeys on the Account page (S-404): add one on this device, rename it,
// remove it. Adding and removing ask who you are first. Signing in with one is
// in /js/sign-in.js.

import {
  passkeysHere,
  passkeyCallsHere,
  addPasskey,
  listPasskeys,
  renamePasskey,
  removePasskey,
} from '/js/passkeys.js';
import { confirmIdentity } from './confirm.js';

const $ = (id) => document.getElementById(id);

function failure(error) {
  const { DEFAULT_MESSAGES, messageKey } = window.OlympusSignIn;
  switch (error && error.code) {
    case 'passkey/exists':
      return 'This device already has a passkey for your account.';
    case 'passkey/recent':
      return 'That took too long. Try again, and sign in when asked.';
    // These say what to do, in the server's words.
    case 'passkey/notKept':
    case 'passkey/full':
    case 'passkey/last':
    case 'passkey/busy':
      return error.message;
    case 'passkey/expired':
    case 'passkey/tooMany':
      return DEFAULT_MESSAGES[messageKey(error.code)];
    default:
      return 'That did not work. Try again.';
  }
}

const day = (iso) => new Date(iso).toLocaleDateString();

function make(tag, attributes, ...children) {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
  el.append(...children);
  return el;
}

// `me()` is who is signed in now; `show(box, text)` is the page's message;
// `changed(names, hasPassword)` is told what there is, each time it is read from
// the server; `hasPassword` is null when that can't tell.
export function attachPasskeys(me, { show, changed }) {
  if (!passkeysHere()) {
    $('passkeys-elsewhere').classList.remove('hidden');
    // They still belong among the ways you sign in.
    if (passkeyCallsHere())
      window.OlympusSignIn.ready
        .then(listPasskeys)
        .then((there) => {
          changed(
            there.passkeys.map((p) => p.name),
            there.hasPassword
          );
        })
        .catch((error) => console.error('Passkeys:', error));
    return;
  }
  const list = $('passkeys-list');
  let passkeys = [];

  // One step at a time, with its button held and its failure told.
  async function step(button, work) {
    show(null);
    button.disabled = true;
    try {
      await work();
    } catch (error) {
      if (error.code === 'passkey/cancelled') return;
      console.error('Passkeys:', error);
      show('error', failure(error));
    } finally {
      button.disabled = false;
    }
  }

  const ready = async () => window.OlympusSignIn.ready;

  // Read again from the server; how it went is the caller's to tell.
  async function refresh() {
    const there = await listPasskeys(await ready());
    passkeys = there.passkeys;
    render();
    changed(
      passkeys.map((p) => p.name),
      there.hasPassword
    );
  }

  function render(renaming) {
    list.replaceChildren(...passkeys.map((p) => (p.id === renaming ? renameForm(p) : row(p))));
    if (renaming) list.querySelector('input').select();
  }

  function row(passkey) {
    const { name, createdAt, lastUsedAt } = passkey;
    const rename = make(
      'button',
      { type: 'button', class: 'btn-small', 'aria-label': `Rename ${name}` },
      'Rename'
    );
    const remove = make(
      'button',
      { type: 'button', class: 'btn-small', 'aria-label': `Remove ${name}` },
      'Remove'
    );
    rename.addEventListener('click', () => {
      show(null);
      render(passkey.id);
    });
    remove.addEventListener('click', () =>
      step(remove, async () => {
        const why = `Before removing the passkey “${name}”, sign in again.`;
        if (!(await confirmIdentity(me(), why, { passkey: true }))) return;
        await removePasskey(await ready(), passkey.id);
        await refresh();
        show(
          'notice',
          `“${name}” can no longer sign in to Olympus. You can delete it from the device’s own passwords too.`
        );
      })
    );
    const used = lastUsedAt ? `last used ${day(lastUsedAt)}` : 'not used yet';
    return make(
      'li',
      { class: 'passkey' },
      make(
        'div',
        { class: 'passkey-about' },
        name,
        make('span', { class: 'acct-sub' }, `Added ${day(createdAt)}, ${used}`)
      ),
      rename,
      remove
    );
  }

  function renameForm(passkey) {
    const input = make('input', {
      type: 'text',
      maxlength: '40',
      autocomplete: 'off',
      'aria-label': `A new name for ${passkey.name}`,
      value: passkey.name,
    });
    const save = make('button', { type: 'submit', class: 'btn-small' }, 'Save');
    const cancel = make('button', { type: 'button', class: 'btn-small' }, 'Cancel');
    const form = make('form', { class: 'passkey-rename', novalidate: '' }, input, save, cancel);
    cancel.addEventListener('click', () => render());
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      step(save, async () => {
        const name = input.value.trim();
        if (!name) {
          show('error', 'Give it a name.');
          return;
        }
        if (name !== passkey.name) await renamePasskey(await ready(), passkey.id, name);
        await refresh();
      });
    });
    return make('li', { class: 'passkey' }, form);
  }

  const add = $('passkey-add');
  add.addEventListener('click', () =>
    step(add, async () => {
      const again = { passkey: passkeys.length > 0 };
      if (!(await confirmIdentity(me(), 'Before adding a passkey, sign in again.', again))) return;
      const added = await addPasskey(
        await ready(),
        passkeys.map((p) => p.name)
      );
      await refresh();
      show('notice', `“${added.name}” is set up. Next time, choose “Use a passkey” to sign in.`);
    })
  );

  $('passkeys-here').classList.remove('hidden');
  refresh().catch((error) => {
    console.error('Passkeys:', error);
    list.replaceChildren(make('li', {}, 'Your passkeys could not be read. Reload to try again.'));
  });
}
