import type { DogState } from '../game/dog';

/** One observable dog drives the bearing, work headline and optional guidance.
 * A held point, then a flushing dog going in, is the urgent approach opportunity; otherwise follow the bird
 * coming to hand before a separate fall search. Ties retain kennel order,
 * after the one dog the handler is talking to, if there is one. */
export function focusedFieldDog<T extends { state: DogState; carryingBirdId: number | null }>(dogs: readonly T[], addressed: number | null = null): T | undefined {
  return dogs.find(dog => dog.state === 'pointing')
    ?? dogs.find(dog => dog.state === 'flushing')
    ?? dogs.find(dog => dog.state === 'retrieving' && dog.carryingBirdId !== null)
    ?? dogs.find(dog => dog.state === 'retrieving')
    ?? (addressed === null ? undefined : dogs[addressed]) ?? dogs[0];
}
