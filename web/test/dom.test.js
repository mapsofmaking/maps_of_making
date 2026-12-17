// node --test: the DOM helpers (web/js/dom.js), on a minimal stand-in for document.
import { test } from 'node:test';
import assert from 'node:assert/strict';

class FakeNode {
  constructor(tag) { this.tagName = tag; this.attrs = {}; this.children = []; this.style = {}; this.listeners = {}; this.className = ''; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  appendChild(c) { this.children.push(c); return c; }
}
globalThis.document = {
  createElement: (tag) => new FakeNode(tag),
  createTextNode: (text) => ({ text }),
};
const { el, escHtml } = await import('../js/dom.js');

test('escHtml escapes the four HTML characters', () => {
  assert.equal(escHtml('<a href="x">&</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;');
  assert.equal(escHtml(null), '');
  assert.equal(escHtml(0), '0');
});

test('el sets class, style, listeners and attributes', () => {
  const fn = () => {};
  const n = el('button', { class: 'chip', style: { marginTop: '2px' }, onclick: fn, disabled: true, hidden: false, title: null, 'data-sid': 'x' });
  assert.equal(n.className, 'chip');
  assert.equal(n.style.marginTop, '2px');
  assert.deepEqual(n.listeners.click, [fn]);
  assert.deepEqual(n.attrs, { disabled: '', 'data-sid': 'x' });
});

test('el appends children, strings as text, skipping null', () => {
  const child = el('span');
  const n = el('div', {}, ['hi', null, child, undefined]);
  assert.deepEqual(n.children, [{ text: 'hi' }, child]);
  assert.deepEqual(el('div', {}, 'one').children, [{ text: 'one' }]);
});
