import { BaseEntity, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import type { PollOption } from './PollOption';
import type { User } from './User';

/** One row per option an account picked. `pollId` is denormalised so "has this account voted" is one index hit. */
@Entity('PollVote')
@Index(['pollId', 'userId'])
@Index(['userId'])
// TypeORM's own BaseEntity: these join rows have no `updated_at`, which the app's base entity would add.
export class PollVote extends BaseEntity {
  @PrimaryColumn({ name: 'option_id', type: 'int' })
  optionId!: number;

  @PrimaryColumn({ name: 'user_id', type: 'int' })
  userId!: number;

  @Column({ name: 'poll_id', type: 'int' })
  pollId!: number;

  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' })
  createdAt!: Date;

  @ManyToOne('PollOption', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'option_id' })
  option?: PollOption;

  @ManyToOne('User', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: User;
}
