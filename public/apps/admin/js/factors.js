(function () {
  'use strict';

  var Pantheon = (window.Pantheon = window.Pantheon || {});

  // How a user signs in, in their detail row, and the reset for one who is
  // locked out (S-407). Everything is set as text: names are the user's own.

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function day(iso) {
    return new Date(iso).toLocaleDateString();
  }

  function lines(factors) {
    var out = [];
    if (factors.password) out.push(['Password', '']);
    if (factors.google) out.push(['Google', '']);
    factors.authenticators.forEach(function (a) {
      out.push([
        'Authenticator app' + (a.name ? ': ' + a.name : ''),
        a.addedAt ? 'added ' + day(a.addedAt) : '',
      ]);
    });
    factors.passkeys.forEach(function (p) {
      out.push([
        'Passkey: ' + p.name,
        'added ' +
          day(p.addedAt) +
          ', ' +
          (p.lastUsedAt ? 'last used ' + day(p.lastUsedAt) : 'not used yet'),
      ]);
    });
    return out;
  }

  Pantheon.factors = {
    render: function (box, user, notice) {
      var factors = user.factors;
      box.innerHTML = '';
      if (!factors) return;

      box.appendChild(el('p', 'detail-label', 'Ways to sign in'));
      var list = el('ul', 'factor-list');
      lines(factors).forEach(function (line) {
        var item = el('li', 'factor', line[0]);
        if (line[1]) item.appendChild(el('span', 'factor-when', line[1]));
        list.appendChild(item);
      });
      if (!list.children.length) list.appendChild(el('li', 'muted', 'None set up yet'));
      box.appendChild(list);

      var error = el('p', 'panel-error hidden factors-error');
      var hasFactors = factors.authenticators.length + factors.passkeys.length > 0;
      if (user.uid === Pantheon.state.currentUser.uid) {
        var own = el('p', 'access-notice muted', 'Change your own on the ');
        var link = el('a', '', 'Account page');
        link.href = '/account/';
        own.appendChild(link);
        own.appendChild(document.createTextNode('.'));
        box.appendChild(own);
      } else if (hasFactors && user.email) {
        box.appendChild(Pantheon.factors.resetControl(box, user, error));
      }
      box.appendChild(error);
      if (notice) box.appendChild(el('p', 'panel-status factors-success', notice));
    },

    resetControl: function (box, user, error) {
      var control = el('div', 'factors-reset');
      var open = el('button', 'btn-danger factors-reset-btn', 'Reset for a locked-out user');
      var confirm = el('div', 'access-diff hidden factors-confirm');
      var actions = el('div', 'access-diff-actions');
      var yes = el('button', 'btn-primary factors-confirm-btn', 'Reset');
      var no = el('button', 'btn-secondary factors-cancel-btn', 'Cancel');
      open.type = yes.type = no.type = 'button';

      confirm.appendChild(
        el(
          'p',
          'diff-lines',
          'This removes their authenticator app and every passkey, signs them out everywhere, ' +
            'and emails ' +
            user.email +
            ' a link to set a password. Be sure it is them who asked: it takes away their ' +
            'second step.'
        )
      );
      actions.appendChild(yes);
      actions.appendChild(no);
      confirm.appendChild(actions);
      control.appendChild(open);
      control.appendChild(confirm);

      function ask(on) {
        open.classList.toggle('hidden', on);
        confirm.classList.toggle('hidden', !on);
        error.classList.add('hidden');
      }
      open.addEventListener('click', function () {
        ask(true);
        no.focus();
      });
      no.addEventListener('click', function () {
        ask(false);
        open.focus();
      });
      yes.addEventListener('click', function () {
        yes.disabled = no.disabled = true;
        error.classList.add('hidden');
        Pantheon.state.functions
          .httpsCallable('resetUserFactors')({ uid: user.uid })
          .then(function (result) {
            user.factors = result.data.factors;
            Pantheon.factors.render(
              box,
              user,
              result.data.emailSent
                ? 'Reset. A link to set a password is on its way to ' + user.email + '.'
                : 'Reset, but the email could not be sent. They can use "Forgot your password?" ' +
                    'on the sign-in page.'
            );
          })
          .catch(function (err) {
            yes.disabled = no.disabled = false;
            error.textContent = err.message || 'Failed to reset how they sign in.';
            error.classList.remove('hidden');
          });
      });
      return control;
    },
  };
})();
