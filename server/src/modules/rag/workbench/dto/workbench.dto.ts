import { ApiProperty } from '@nestjs/swagger';

export class RankItemView {
  @ApiProperty()
  name!: string;

  @ApiProperty()
  count!: number;
}

export class WorkbenchView {
  @ApiProperty()
  publishedAgents!: number;

  @ApiProperty()
  knowledges!: number;

  @ApiProperty()
  documents!: number;

  @ApiProperty()
  todayQuestions!: number;

  @ApiProperty({ description: '模型消耗尚未记录，目前固定为 0' })
  todayTokens!: number;

  @ApiProperty({ description: '今日兜底回答占回答数的百分比' })
  noAnswerRate!: number;

  @ApiProperty({ type: [String], description: '近 7 个自然日，MM-DD' })
  days!: string[];

  @ApiProperty({ type: [Number] })
  questionCounts!: number[];

  @ApiProperty({ type: [Number] })
  tokenCounts!: number[];

  @ApiProperty({ type: () => [RankItemView] })
  knowledgeRank!: RankItemView[];

  @ApiProperty({ type: () => [RankItemView] })
  agentRank!: RankItemView[];
}
