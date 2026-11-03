const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizePhone } = require('../server/lib/phone');

test('номера Кыргызстана приводятся к E.164', () => {
  for (const raw of ['0555123456', '0555 123 456', '555123456', '+996 555 123-456', '996555123456', '00996555123456', '(0555) 12-34-56']) {
    assert.equal(normalizePhone(raw), '+996555123456', raw);
  }
});

test('городской номер Бишкека', () => {
  assert.equal(normalizePhone('0312 123456'), '+996312123456');
});

test('иностранный номер с плюсом сохраняется', () => {
  assert.equal(normalizePhone('+7 701 123 45 67'), '+77011234567');
});

test('мусор не считается номером', () => {
  assert.equal(normalizePhone('abc'), null);
  assert.equal(normalizePhone('12'), null);
  assert.equal(normalizePhone(''), null);
});
