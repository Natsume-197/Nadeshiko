import { BaseEntity, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import type { Poll } from './Poll';

/** One answer of a poll, in `position` order. */
@Entity('PollOption')
@Index(['pollId', 'position'])
// TypeORM's own BaseEntity: options have no timestamps, which the app's base entity would add.
export class PollOption extends BaseEntity {
  @PrimaryColumn({ type: 'int', generated: 'increment' })
  id!: number;

  @Column({ name: 'public_id', type: 'uuid', unique: true, generated: 'uuid' })
  publicId!: string;

  @Column({ name: 'poll_id', type: 'int' })
  pollId!: number;

  @Column({ type: 'varchar', length: 120 })
  label!: string;

  @Column({ type: 'int' })
  position!: number;

  @Column({ name: 'vote_count', type: 'int', default: 0 })
  voteCount!: number;

  @ManyToOne('Poll', 'options', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'poll_id' })
  poll?: Poll;
}
