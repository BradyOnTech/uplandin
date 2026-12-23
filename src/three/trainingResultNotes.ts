import { buildTrainingStory, fieldStoryText, type FieldStory } from '../game/fieldStory';
import { TRAINING_DRILLS, type TrainingResult } from '../game/training';

/** What a training session can actually report: repetitions, drill and dog. */
export function trainingResultStory(result: TrainingResult, dogName = '', totalRounds?: number): FieldStory {
  const planned = totalRounds && totalRounds > 0 ? totalRounds
    : result.config.drill === 'field-trial' ? 4 : 3;
  return buildTrainingStory({
    drillName: TRAINING_DRILLS[result.config.drill]?.name ?? result.config.drill,
    drillId: result.config.drill,
    score: result.score,
    medal: result.medal,
    completed: result.completed,
    roundsCompleted: result.rounds.filter((round) => round.completed).length,
    rounds: planned,
  }, dogName);
}

export function trainingResultNoteText(result: TrainingResult, dogName = '', totalRounds?: number): string {
  const story = trainingResultStory(result, dogName, totalRounds);
  return [fieldStoryText(story), story.next].filter(Boolean).join(' ');
}

/** Append one plain field-note paragraph to the existing training overview. */
export function renderTrainingResultStory(container: HTMLElement, result: TrainingResult, dogName = '', totalRounds?: number): void {
  const text = trainingResultNoteText(result, dogName, totalRounds);
  if (!text) return;
  const note = document.createElement('p');
  note.className = 'field-notes-story training-result-story';
  note.textContent = text;
  container.append(note);
}
