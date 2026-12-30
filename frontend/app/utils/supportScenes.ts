/** Scenes of BOCCHI THE ROCK! that /plus shows, by `episode/scene`: the same files that the search shows. */
const FILES = 'https://cdn.nadeshiko.co/media/130003';

export const bocchiScene = (scene: string) => ({ picture: `${FILES}/${scene}.webp`, sound: `${FILES}/${scene}.mp3` });
