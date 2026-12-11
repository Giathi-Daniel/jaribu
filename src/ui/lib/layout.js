import { h, icon, mount } from './dom.js';
import { href } from './links.js';

/** Shared header and footer so every page reads as one product. */
export function renderChrome({ back } = {}) {
  const header = document.getElementById('header');
  const footer = document.getElementById('footer');
  if (header) {
    mount(
      header,
      h('a', { class: 'skip', href: '#main' }, 'Skip to content'),
      h('div', { class: 'bar' },
        back ? h('a', { class: 'iconbtn', href: back.href, 'aria-label': back.label }, icon('back', { stroke: true })) : null,
        h('a', { class: 'wordmark', href: href.home() }, icon('tag', { size: 22 }), 'jaribu'),
        h('nav', { class: 'bar__nav' }, h('a', { href: href.shop('kona-thrift'), class: 'navlink' }, 'Demo shop'), h('a', { href: href.studio(), class: 'pill-link' }, 'Sell')),
      ),
    );
  }
  if (footer) {
    mount(
      footer,
      h('p', {}, h('strong', {}, 'jaribu'), ' (Swahili for “try”): a try-on storefront for secondhand fashion.'),
      h('p', { class: 'muted' }, 'Try-on previews are AI-generated and may differ from the real piece.'),
    );
  }
}

/** Speaks a status change to screen-reader users without moving their focus. */
export function announce(message) {
  const region = document.getElementById('announce');
  if (!region) return;
  region.textContent = '';
  setTimeout(() => { region.textContent = message; }, 50);
}

export function errorState(target, message, action) {
  mount(target, h('div', { class: 'state' }, h('h2', {}, 'Something went wrong'), h('p', {}, message), action ?? h('a', { class: 'btn', href: href.home() }, 'Go home')));
}

export function skeletonGrid(target, count = 6) {
  mount(target, h('div', { class: 'grid' }, Array.from({ length: count }, () => h('div', { class: 'card card--skeleton', 'aria-hidden': 'true' }))));
}
