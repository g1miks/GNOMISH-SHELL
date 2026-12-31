// The Windows Runtime from koffi: COM objects with six methods of IInspectable in front, strings as HSTRING, and
// operations that are asked until they are done. Only for the helper threads (see threads.js), never the main one.
// (What the methods of an interface are, in which order, and its id: C:\Windows\System32\WinMetadata\*.winmd.)
const koffi = require('koffi');
const { com } = require('./volume');
const { N, guid, proto, method, release } = com;

const combase = koffi.load('combase.dll');
const RoInitialize = combase.func('int32 __stdcall RoInitialize(int32 type)');
const RoGetActivationFactory = combase.func(`int32 __stdcall RoGetActivationFactory(void *name, GUID${N} *iid, _Out_ void **out)`);
const WindowsCreateString = combase.func('int32 __stdcall WindowsCreateString(str16 text, uint32 length, _Out_ void **out)');
const WindowsDeleteString = combase.func('int32 __stdcall WindowsDeleteString(void *s)');
const WindowsGetStringRawBuffer = combase.func('str16 __stdcall WindowsGetStringRawBuffer(void *s, _Out_ uint32 *length)');

const IID_IAsyncInfo = guid('00000036-0000-0000-C000-000000000046');
const P = {
  query: proto(`int32 __stdcall RQuery${N}(void *self, GUID${N} *iid, _Out_ void **out)`),
  object: proto(`int32 __stdcall RObject${N}(void *self, _Out_ void **out)`),
  at: proto(`int32 __stdcall RAt${N}(void *self, uint32 i, _Out_ void **out)`), // or any other number in
  named: proto(`int32 __stdcall RNamed${N}(void *self, void *name, _Out_ void **out)`),
  tell: proto(`int32 __stdcall RTell${N}(void *self, uint32 n)`),
  uint: proto(`int32 __stdcall RUint${N}(void *self, _Out_ uint32 *n)`),
  byte: proto(`int32 __stdcall RByte${N}(void *self, _Out_ uint8 *b)`),
  long: proto(`int32 __stdcall RLong${N}(void *self, _Out_ int64 *n)`),
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const failed = (index, hr) => new Error('windows runtime: method ' + index + ' answered 0x' + (hr >>> 0).toString(16));

// What method `index` gives; args: what it takes before that
function ask(obj, index, p, ...args) {
  const out = [null];
  const hr = method(obj, index, p)(obj, ...args, out);
  if (hr < 0) throw failed(index, hr);
  return out[0];
}
function tell(obj, index, n) {
  const hr = method(obj, index, P.tell)(obj, n);
  if (hr < 0) throw failed(index, hr);
}
const flag = (obj, index) => !!ask(obj, index, P.byte);
function text(obj, index) {
  const s = ask(obj, index, P.object);
  if (!s) return '';
  try { return WindowsGetStringRawBuffer(s, [0]) || ''; } finally { WindowsDeleteString(s); }
}
// fn(the object); null when there is none
function holding(o, fn) {
  if (!o) return null;
  try { return fn(o); } finally { release(o); }
}
// fn(the object the method gives)
const using = (obj, index, fn) => holding(ask(obj, index, P.object), fn);
// fn(string as Windows takes it)
function withString(s, fn) {
  const h = [null];
  WindowsCreateString(s, s.length, h);
  try { return fn(h[0]); } finally { WindowsDeleteString(h[0]); }
}
// fn(each object of a list)
function each(list, fn) {
  const n = ask(list, 7, P.uint);
  for (let i = 0; i < n; i++) {
    const out = [null];
    if (method(list, 6, P.at)(list, i, out) >= 0 && out[0]) fn(out[0]);
  }
}

// Waits for the operation. -> what it gives, read with p
async function done(op, p, ms = 3000) {
  const info = [null];
  try {
    if (method(op, 0, P.query)(op, IID_IAsyncInfo, info) < 0) throw new Error('windows runtime: no IAsyncInfo');
    for (const until = Date.now() + ms; ;) {
      const status = ask(info[0], 7, P.uint);
      if (status === 1) return ask(op, 8, p);
      if (status !== 0) throw new Error('windows runtime: operation ended with status ' + status);
      if (Date.now() > until) throw new Error('windows runtime: no answer');
      await sleep(2);
    }
  } finally {
    if (info[0]) release(info[0]);
    release(op);
  }
}
const finish = (obj, index, p) => done(ask(obj, index, P.object), p); // starts it as well

// The object that has the class's static methods; to be released
function factory(name, iid) {
  RoInitialize(1); // free threaded; "already initialised" is fine
  const out = [null];
  const hr = withString(name, (h) => RoGetActivationFactory(h, iid, out));
  if (hr < 0) throw new Error(name + ' is not available: 0x' + (hr >>> 0).toString(16));
  return out[0];
}

module.exports = { P, ask, tell, flag, text, using, holding, withString, each, done, finish, factory, sleep };
