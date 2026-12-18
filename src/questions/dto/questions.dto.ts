import { IsBoolean, IsIn, IsOptional } from 'class-validator';
import { PagedQueryDto } from '../../common/pagination/paged-query.dto';
import { TrimmedText } from '../../common/validation/contact-fields';

export const MAX_QUESTION_LENGTH = 1000;
export const MAX_ANSWER_LENGTH = 2000;

export const QUESTION_STATES = ['waiting', 'answered'] as const;
export type QuestionState = (typeof QUESTION_STATES)[number];

export class AskQuestionDto {
  @TrimmedText(MAX_QUESTION_LENGTH, 5)
  question: string;
}

export class AnswerQuestionDto {
  @TrimmedText(MAX_ANSWER_LENGTH)
  answer: string;
}

export class QuestionVisibilityDto {
  @IsBoolean()
  hidden: boolean;
}

/** search: artwork title, question and answer text. */
export class QuestionsQueryDto extends PagedQueryDto {
  @IsOptional()
  @IsIn(QUESTION_STATES)
  state?: QuestionState;
}
