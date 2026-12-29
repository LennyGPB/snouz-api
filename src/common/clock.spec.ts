import { ageOn, dayStart, fromParis, gameDay, toParis } from './clock.js';

it('le jour change à minuit, heure de Paris', () => {
  expect(gameDay(new Date('2027-01-10T22:59:59Z'), 0)).toBe('2027-01-10');
  expect(gameDay(new Date('2027-01-10T23:00:00Z'), 0)).toBe('2027-01-11');
  expect(gameDay(new Date('2027-07-10T22:00:00Z'), 0)).toBe('2027-07-11');
  expect(gameDay(new Date('2027-01-11T03:00:00Z'), 6)).toBe('2027-01-10');
});
it('les nuits de changement d’heure tombent juste', () => {
  expect(dayStart('2027-03-28', 0).toISOString()).toBe('2027-03-27T23:00:00.000Z');
  expect(dayStart('2027-03-29', 0).toISOString()).toBe('2027-03-28T22:00:00.000Z');
  expect(dayStart('2027-11-01', 0).toISOString()).toBe('2027-10-31T23:00:00.000Z');
});
it('aller-retour avec l’heure de Paris', () => expect(toParis(fromParis('2027-08-01T20:15'))).toBe('2027-08-01T20:15'));
it('l’âge se compte au jour près', () => {
  expect(ageOn('2013-12-30', '2026-12-29')).toBe(12);
  expect(ageOn('2013-12-29', '2026-12-29')).toBe(13);
  expect(ageOn('2012-02-29', '2025-02-28')).toBe(12);
});
