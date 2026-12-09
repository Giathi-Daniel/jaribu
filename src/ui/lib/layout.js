import { h, icon, mount } from './dom.js';

/** Shared header and footer so every page reads as one product. */
export function renderChrome({ back } = {}) {
  const header = document.getElementById('header');
  const footer = document.getElementById('footer');
  if (header) {
    mount(
      header,
      h('div', { class: 'bar' },
        back ? h('a', { class: 'iconbtn', href: back.href, 'aria-label': back.label }, icon('back', { stroke: true })) : null,
        h('a', { class: 'wordmark', href: '/' }, icon('tag', { size: 22 }), 'jaribu'),
        h('nav', { class: 'bar__nav' }, h('a', { href: '/s/kona-thrift', class: 'navlink' }, 'Demo shop'), h('a', { href: '/studio', class: 'pill-link' }, 'Sell')),
      ),
    );
  }
  if (footer) {
    mount(
      footer,
      h('p', {}, h('strong', {}, 'jaribu'), ' · try it on before you buy it.'),
      h('p', { class: 'muted' }, 'Try-on previews are AI-generated and may differ from the real piece. Your photo is used only to create your preview and is not stored by Jaribu.'),
    );
  }
}

export function errorState(target, message, action) {
  mount(target, h('div', { class: 'state' }, h('h2', {}, 'Something went wrong'), h('p', {}, message), action ?? h('a', { class: 'btn', href: '/' }, 'Go home')));
}

export function skeletonGrid(target, count = 6) {
  mount(target, h('div', { class: 'grid' }, Array.from({ length: count }, () => h('div', { class: 'card card--skeleton', 'aria-hidden': 'true' }))));
}
