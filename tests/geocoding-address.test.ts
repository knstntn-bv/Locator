import { test } from 'node:test';
import assert from 'node:assert/strict';
import { geocodedAddress, addressToFill } from '../src/geocoding-address.ts';
const place = { city: 'Москва', street: 'Тверская улица', housenumber: '12', result_type: 'building', country: 'Россия', postcode: '123456', formatted: 'Площадка, полный адрес' };
test('address uses structured components without country, postcode or venue name', () => {
  assert.equal(geocodedAddress(place), 'Москва, Тверская улица, 12');
  assert.equal(geocodedAddress({ village: 'Посёлок', street: 'Лесная' }), 'Посёлок, Лесная');
});
test('broad results and venue-only results do not become street addresses', () => {
  assert.equal(geocodedAddress({ city: 'Москва', result_type: 'city' }), null);
  assert.equal(geocodedAddress({ city: 'Москва', housenumber: '12' }), null);
  assert.equal(geocodedAddress({ ...place, result_type: 'district' }), null);
});
test('address fills only if absent both before search and at selection', () => {
  assert.equal(addressToFill('', true, place), 'Москва, Тверская улица, 12');
  assert.equal(addressToFill('Мой адрес', true, place), null);
  assert.equal(addressToFill('', false, place), null);
  assert.equal(addressToFill('  ', true, place), 'Москва, Тверская улица, 12');
});

test('district is included with suburb fallback and no repetition of city', () => {
  assert.equal(geocodedAddress({ ...place, district: 'Тверской район' }), 'Москва, Тверской район, Тверская улица, 12');
  assert.equal(geocodedAddress({ ...place, suburb: 'Тверской район' }), 'Москва, Тверской район, Тверская улица, 12');
  assert.equal(geocodedAddress({ ...place, district: 'Москва' }), 'Москва, Тверская улица, 12');
});
