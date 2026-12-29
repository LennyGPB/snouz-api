import { Injectable } from '@nestjs/common';

/** L'heure du serveur. Une classe, pour que les tests puissent avancer le temps. */
@Injectable()
export class Clock {
  now(): Date {
    return new Date();
  }
}

const TZ = 'Europe/Paris';
const format = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

function paris(at: Date) {
  const p = Object.fromEntries(format.formatToParts(at).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), wall: Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`) };
}

export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** Le jour de jeu, qui change à `resetHour`, heure de Paris. */
export function gameDay(at: Date, resetHour: number): string {
  const p = paris(at);
  return p.hour < resetHour ? addDays(p.day, -1) : p.day;
}

/** L'instant exact où un jour de jeu commence, changements d'heure compris. */
export function dayStart(day: string, resetHour: number): Date {
  const wall = Date.parse(`${day}T${String(resetHour).padStart(2, '0')}:00:00Z`);
  let at = wall;
  for (let i = 0; i < 2; i++) at = wall - (paris(new Date(at)).wall - at);
  return new Date(at);
}

export const asDate = (day: string) => new Date(`${day}T00:00:00Z`);

/** Une heure écrite à Paris (« 2027-01-05T20:00 ») vers un instant, et l'inverse, pour la page admin. */
export function fromParis(local: string): Date {
  const wall = Date.parse(`${local.slice(0, 16)}:00Z`);
  let at = wall;
  for (let i = 0; i < 2; i++) at = wall - (paris(new Date(at)).wall - at);
  return new Date(at);
}
export const toParis = (at: Date) => new Date(paris(at).wall).toISOString().slice(0, 16);

export function ageOn(birth: string, today: string): number {
  const [y, m, d] = birth.split('-').map(Number);
  const [ty, tm, td] = today.split('-').map(Number);
  return ty - y - (tm < m || (tm === m && td < d) ? 1 : 0);
}
