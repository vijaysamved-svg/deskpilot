/* Slides: presentations, in the Writing Studio. There is no quick editor: decks open in PilotDeck, inside this workspace. */
'use strict';
(() => {
const SL = {
  path: null,
  mount(el) {
    this.el = el;
    el.append(h('div', { class: 'bar' }, h('span', { class: 'title' }, 'Slides'),
      UI.btn('Open', async () => { const p = await Studio.pickFromShelf(['pptx', 'odp'], 'Open a presentation'); if (p) Studio.open(p, 'slides'); }),
      UI.btn('New presentation', () => this.full(null), 'Start a new deck in PilotDeck', 'primary'), h('div', { class: 'grow' })));
    el.append(h('div', { class: 'empty-ws' },
      h('b', {}, 'Presentations open in PilotDeck, right here.'),
      h('span', {}, 'Open a PowerPoint (.pptx) or OpenDocument (.odp) file, or start a new deck. Use Full above to switch to it.')));
  },
  async full(path) {
    this.path = path;
    const apps = await Studio.craftApps(), a = appFor(apps, 'slides');
    if (!a) { Studio.toast('PilotDeck is not installed on this PC', true); return; }
    Studio.lastFile = Studio.lastFile || {}; Studio.lastFile.slides = path;
    await Studio.fullOn('slides', a);
  },
  async open(path) { await this.full(path); },
};
Studio.register('slides', SL);
})();
