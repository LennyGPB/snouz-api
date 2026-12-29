import type { Rarity } from '../generated/prisma/client.js';

type Ligne = [id: string, name: string, rarity: Rarity, color: string, swallowedFr: string, swallowedEn: string, problemFr: string, problemEn: string];

const C = 'COMMON',
  R = 'RARE',
  E = 'EPIC',
  L = 'LEGENDARY';

/** Les 30 premiers blobs. Ensuite, la base fait foi. */
const LIGNES: Ligne[] = [
  ['snouz', 'Snouz', C, '#3D6BFF', 'un réveil', 'an alarm clock', "Dès qu'il s'endort, il sonne.", 'The second he dozes off, he rings.'],
  ['pimou', 'Pimou', C, '#FF3B1F', 'un piment', 'a chili pepper', 'Il explose pour un rien.', 'He blows up over nothing.'],
  ['soko', 'Soko', C, '#F27A22', 'une chaussette', 'a sock', "Il cherche toujours l'autre.", "He's still looking for the other one."],
  ['vuh', 'Vuh', C, '#E23A8E', 'un téléphone', 'a phone', "Il attend un message, c'est une pub.", "He's waiting for a text. It's an ad."],
  ['glagla', 'Glagla', C, '#4CB8EE', 'un glaçon', 'an ice cube', 'Il grelotte même en été.', 'He shivers even in summer.'],
  ['plouk', 'Plouk', C, '#1FA59B', 'un parapluie', 'an umbrella', "Il s'ouvre n'importe quand.", 'He pops open whenever.'],
  ['croki', 'Croki', C, '#D9A860', 'un crayon', 'a pencil', 'Il se fait gribouiller dessus.', 'He keeps getting doodled on.'],
  ['bulo', 'Bulo', C, '#45C79A', 'un savon', 'a bar of soap', 'Son hoquet fait des bulles.', 'His hiccups come out as bubbles.'],
  ['melo', 'Mélo', C, '#F47A5E', 'une radio', 'a radio', 'Elle change de chanson toute seule.', 'It changes songs all by itself.'],
  ['moka', 'Moka', C, '#96552C', 'un café', 'a coffee', 'Il ne dort plus.', "He doesn't sleep anymore."],
  ['cactou', 'Cactou', C, '#2B9250', 'un cactus', 'a cactus', 'Il veut un câlin, mais il pique.', 'He wants a hug, but he stings.'],
  ['boinko', 'Boinko', C, '#12B4C6', 'un ressort', 'a spring', 'Il rebondit trop haut.', 'He bounces way too high.'],
  ['popko', 'Popko', C, '#EBC04C', 'du popcorn', 'some popcorn', 'Ça saute sans prévenir.', 'It pops without warning.'],
  ['babou', 'Babou', C, '#8FA02C', 'une éponge', 'a sponge', "Il gonfle dès qu'il pleut.", 'He swells up when it rains.'],
  ['flotti', 'Flotti', R, '#A24DF0', 'un ballon', 'a balloon', "Il s'envole sans le vouloir.", 'He floats off by accident.'],
  ['minwi', 'Minwi', R, '#7CCB3A', 'un fromage', 'some cheese', 'Une souris était dedans.', 'There was a mouse in it.'],
  ['ideo', 'Idéo', R, '#F0B41C', 'une ampoule', 'a light bulb', 'Il oublie toutes ses idées.', 'He forgets every idea he has.'],
  ['foto', 'Foto', R, '#505C86', 'un appareil photo', 'a camera', 'Il éternue au moment du flash.', 'He sneezes right on the flash.'],
  ['dede', 'Dédé', R, '#C01F48', 'un dé', 'a die', 'Le dé choisit son humeur.', 'The die picks his mood.'],
  ['volto', 'Volto', R, '#A5D40E', 'une pile', 'a battery', 'Il passe de 100 % à 0 % en deux secondes.', 'He goes from 100% to 0% in two seconds.'],
  ['cumulo', 'Cumulo', R, '#8FA9DE', 'un nuage', 'a cloud', "Il pleut à l'intérieur.", "It's raining inside."],
  ['miro', 'Miro', R, '#E594AE', 'un miroir', 'a mirror', "Il se trouve sublime, jusqu'à ce qu'il craque.", "He thinks he's gorgeous, until he cracks."],
  ['kompa', 'Kompa', R, '#17788C', 'une boussole', 'a compass', 'Il se perd quand même.', 'He still gets lost.'],
  ['sire', 'Sire', E, '#7A3BE0', 'une couronne', 'a crown', "Elle est trop lourde, elle l'aplatit.", "It's too heavy. It squashes him."],
  ['kling', 'Kling', E, '#7E93C4', 'un aimant', 'a magnet', 'Tout se colle à lui.', 'Everything sticks to him.'],
  ['spektro', 'Spektro', E, '#8AD3DE', 'un fantôme', 'a ghost', "Il disparaît dès qu'on le regarde.", 'He vanishes when you look at him.'],
  ['disko', 'Disko', E, '#E01F9E', 'une boule à facettes', 'a disco ball', 'Il danse même en dormant.', 'He dances even in his sleep.'],
  ['tadam', 'Tadam', E, '#3440B8', 'un chapeau de magicien', "a magician's hat", 'Il rate tous ses tours.', 'He botches every trick.'],
  ['zero', 'Zéro', L, '#8A4BFF', 'une planète', 'a planet', 'Il aspire tout, puis rote et tout ressort.', 'He sucks it all in, burps, and out it comes.'],
  ['tempo', 'Tempo', L, '#E3A21A', 'un sablier', 'an hourglass', 'Il remonte le temps à chaque bêtise.', 'He rewinds time after every blunder.'],
];

export const BLOBS = LIGNES.map(([id, name, rarity, color, swallowedFr, swallowedEn, problemFr, problemEn], position) => ({
  id,
  name,
  rarity,
  color,
  swallowedFr,
  swallowedEn,
  problemFr,
  problemEn,
  position,
}));
