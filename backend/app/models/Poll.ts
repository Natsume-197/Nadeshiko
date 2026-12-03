import { Column, Entity, Index, JoinColumn, ManyToOne, OneToMany, PrimaryColumn } from 'typeorm';
import { BaseEntity } from './base.entity';
import type { PollOption } from './PollOption';
import type { User } from './User';

/** Who may vote: every signed-in account, or patrons only (the same check as custom themes). */
export enum PollAudience {
  ALL = 'ALL',
  PATRONS = 'PATRONS',
}

export const POLL_MIN_OPTIONS = 2;
export const POLL_MAX_OPTIONS = 6;

/**
 * A question the admin asks readers (task 60). One vote per account, final; with `multiple` a vote may pick several
 * options. `voterCount` counts accounts, each option's `voteCount` counts the accounts that picked it.
 */
@Entity('Poll')
@Index(['closesAt'])
export class Poll extends BaseEntity {
  @PrimaryColumn({ type: 'int', generated: 'increment' })
  id!: number;

  @Column({ name: 'public_id', type: 'uuid', unique: true, generated: 'uuid' })
  publicId!: string;

  @Column({ type: 'varchar', length: 200 })
  question!: string;

  @Column({ type: 'boolean', default: false })
  multiple!: boolean;

  @Column({ type: 'enum', enum: PollAudience, enumName: 'Poll_audience_enum', default: PollAudience.ALL })
  audience!: PollAudience;

  /** Null keeps the poll open until the admin closes it. */
  @Column({ name: 'closes_at', type: 'timestamptz', nullable: true })
  closesAt!: Date | null;

  @Column({ name: 'voter_count', type: 'int', default: 0 })
  voterCount!: number;

  @Column({ name: 'created_by_user_id', type: 'int', nullable: true })
  createdByUserId!: number | null;

  @ManyToOne('User', { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'created_by_user_id' })
  createdBy?: User | null;

  @OneToMany('PollOption', 'poll')
  options?: PollOption[];

  isOpen(now: Date = new Date()): boolean {
    return this.closesAt === null || this.closesAt.getTime() > now.getTime();
  }
}
