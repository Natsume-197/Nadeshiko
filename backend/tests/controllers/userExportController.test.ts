import { randomUUID } from 'node:crypto';
import { request } from '../helpers/http';
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { useRawQueriesAgainstTestDb } from '../helpers/rawQuery';
import { setupTestSuite, createTestApp, signInAs, TestDataSource } from '../helpers/setup';
import {
  DAY,
  dayInAnki,
  keyOf,
  knew,
  NOMU,
  seedAnkiDeck,
  seedAnkiLog,
  seedDeck,
  seedWords,
  TABERU,
} from '../helpers/studyFixtures';
import { seedCoreFixtures, type CoreFixtures } from '../fixtures/core';
import { loadFixtures } from '../fixtures/loader';

import { UserActivity, ActivityType } from '@app/models/UserActivity';
import { UserMediaAffinity } from '@app/models/UserMediaAffinity';
import { AccountQuotaUsage } from '@app/models/AccountQuotaUsage';
import { Collection, CollectionVisibility } from '@app/models/Collection';
import { CollectionSegment } from '@app/models/CollectionSegment';
import { Report, ReportSource, ReportTargetType, ReportReason } from '@app/models/Report';
import { User } from '@app/models/User';
import { Segment, SegmentStatus, SegmentStorage, ContentRating } from '@app/models/Segment';
import { sendNote } from '@app/services/anki/outbox';
import { actOnCards } from '@app/services/study/actions';
import { saveReviews } from '@app/services/study/reviews';
import { updateStudySettings } from '@app/services/study/settings';

let segmentCounter = 0;
async function createTestSegment(mediaId: number): Promise<Segment> {
  segmentCounter += 1;
  const uuid = `export-seg-${segmentCounter}`;
  return Segment.save({
    uuid,
    publicId: `pub-${uuid}`,
    position: segmentCounter,
    status: SegmentStatus.ACTIVE,
    startTimeMs: 0,
    endTimeMs: 1000,
    contentJa: 'テスト',
    contentEs: 'prueba',
    contentEn: 'test',
    contentRating: ContentRating.SAFE,
    ratingAnalysis: { scores: {}, tags: {} },
    storage: SegmentStorage.R2,
    hashedId: `hash-export-${segmentCounter}`,
    episode: 1,
    mediaId,
    storageBasePath: '/test',
  });
}

setupTestSuite();
useRawQueriesAgainstTestDb();

const app = createTestApp();

let fixtures: CoreFixtures;
beforeAll(async () => {
  fixtures = await seedCoreFixtures();
});
beforeEach(() => {
  signInAs(app, fixtures.users.kevin);
});

describe('GET /v1/user/export', () => {
  it('returns profile, preferences, and empty arrays when user has no data', async () => {
    const res = await request(app).get('/v1/user/export');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      profile: {
        id: fixtures.users.kevin.id,
        username: 'kevin',
        email: 'kevin@nadeshiko.test',
      },
      activity: [],
      collections: [],
      reports: [],
    });
    expect(res.body.profile.createdAt).toBeDefined();
    expect(res.body.preferences).toBeDefined();
  });

  // The whole export ships as one JSON body, so each section has a ceiling. Saying so in the
  // response is what keeps a capped export from reading as a complete one.
  it('reports every section as complete when nothing hit its ceiling', async () => {
    const res = await request(app).get('/v1/user/export');

    expect(res.status).toBe(200);
    expect(res.body.truncated).toEqual({
      activity: false,
      collections: false,
      collectionSegments: false,
      reports: false,
      mediaAffinity: false,
      study: false,
    });
  });

  it('includes the media affinity tally, which lives outside the activity log', async () => {
    await UserMediaAffinity.save({
      userId: fixtures.users.kevin.id,
      mediaPublicId: 'ExportedMed1',
      periodYyyymm: AccountQuotaUsage.getCurrentPeriodYyyymm(),
      ankiCount: 3,
    });

    const res = await request(app).get('/v1/user/export');

    expect(res.status).toBe(200);
    expect(res.body.mediaAffinity).toEqual([expect.objectContaining({ mediaPublicId: 'ExportedMed1', ankiCount: 3 })]);
  });

  it('includes what the reader studies, with every answer, also of the words they took out', async () => {
    const { kevin, david } = fixtures.users;
    await seedWords([TABERU, NOMU]);
    const collection = await Collection.save(
      Collection.create({ name: 'To study', userId: kevin.id, visibility: CollectionVisibility.PRIVATE }),
    );
    const at = Date.now() - DAY;
    await updateStudySettings(TestDataSource, kevin.id, { newPerDay: 5 });
    const { deck } = await seedDeck(kevin.id, [{ kind: 'collection', collection: collection.publicId }], {
      name: 'Saved',
      settings: { newPerDay: 3 },
    });
    await saveReviews(TestDataSource, kevin.id, [knew(TABERU, at, { deckId: deck }), knew(NOMU, at)]);
    await actOnCards(TestDataSource, kevin.id, 'remove', [keyOf(NOMU)]);
    await saveReviews(TestDataSource, david.id, [knew(TABERU, at)]);

    const res = await request(app).get('/v1/user/export');

    expect(res.status).toBe(200);
    expect(res.body.study).toMatchObject({
      settings: { newPerDay: 5, started: true },
      decks: [
        {
          name: 'Saved',
          settings: { newPerDay: 3 },
          sources: [{ kind: 'collection', collection: collection.publicId, active: true }],
        },
      ],
      cards: [
        {
          key: keyOf(TABERU),
          word: '食べる',
          deck: 'Saved',
          removed: false,
          schedule: { state: 'review', reps: 1 },
          reviews: [{ at, rating: 3, ms: 4000 }],
        },
        { key: keyOf(NOMU), word: '飲む', removed: true, reviews: [{ at, rating: 3 }] },
      ],
    });
    expect(res.body.study.cards).toHaveLength(2);
    expect(res.body.study.anki).toEqual({ links: [], notes: [], decks: [], answers: [] });
  });

  it('includes the Ankis of the reader, their deck, and what went to them, but never a key', async () => {
    const { kevin, david } = fixtures.users;
    for (const user of [kevin, david]) {
      const [{ id }] = await TestDataSource.query(
        `INSERT INTO "apikey" (key, "referenceId") VALUES ($1, $2) RETURNING id`,
        [`secret-${user.id}`, String(user.id)],
      );
      await TestDataSource.query(
        `INSERT INTO "AnkiLink" (user_id, key_id, about) VALUES ($1, $2, '{"anki": "26.11"}')`,
        [user.id, id],
      );
    }
    await sendNote(TestDataSource, kevin.id, randomUUID(), {
      deck: 'Mining',
      model: 'Lapis',
      fields: { Word: '猫' },
      tags: [],
      media: [],
      word: '猫',
    });
    for (const [user, card] of [
      [kevin, 1_700_000_000_123],
      [david, 7],
    ] as const) {
      const deck = await seedAnkiDeck(
        user.id,
        [{ word: '猫' }, { word: '犬', state: 2, days: 12, dueAt: Date.parse('2026-12-30T10:00:00Z') }],
        {
          history: [
            dayInAnki(
              20_810,
              [
                ['learning', 3],
                ['young', 1],
                ['young', 3, 4],
                ['mature', 4, 3],
              ],
              { words: 8, met: 2, ms: 4_000, learned: 1, hour: 20 },
            ),
          ],
        },
      );
      const at = Date.parse('2026-12-23T20:00:00Z');
      await seedAnkiLog(user.id, deck, [
        { at: at - 40 * DAY, card: 1, ease: 1, interval: -600, last: 9 },
        { at, card: 2, ease: 4, interval: 12, last: 5 },
      ]);
      await TestDataSource.query(
        `INSERT INTO "AnkiReview" (user_id, client_id, deck_id, card_id, rating, reviewed_at, duration_ms, interval)
         VALUES ($1, $2, $3, $4, 3, '2026-12-23T10:00:00Z', 4000, 12)`,
        [user.id, randomUUID(), deck, card],
      );
    }

    const res = await request(app).get('/v1/user/export');

    expect(res.body.study.anki).toEqual({
      links: [expect.objectContaining({ about: { anki: '26.11' }, createdAt: expect.any(Number) })],
      notes: [expect.objectContaining({ word: '猫', note: expect.objectContaining({ deck: 'Mining' }), doneAt: null })],
      decks: [
        {
          name: 'Mining',
          status: 'ready',
          sentAt: expect.any(Number),
          words: [
            expect.objectContaining({ card: 1, word: '猫', state: 'new', dueAt: null }),
            {
              card: 2,
              word: '犬',
              reading: '犬',
              state: 'review',
              suspended: false,
              dueAt: '2026-12-30T10:00:00.000Z',
              lastReviewAt: null,
              intervalDays: 12,
              stability: 12,
              difficulty: 5,
              reps: 4,
              lapses: 0,
            },
          ],
          days: [
            {
              day: '2026-12-23',
              answers: 9,
              words: 8,
              durationMs: 36_000,
              begun: 2,
              young: 5,
              youngRemembered: 4,
              known: 3,
              knownRemembered: 3,
              learned: 1,
              buttons: [0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 4, 0, 0, 0, 0, 3],
              durations: [4_000, 0, 20_000, 12_000],
              hours: [[20, 9, 8]],
            },
          ],
          // The last ones first.
          history: [
            expect.objectContaining({ at: Date.parse('2026-12-23T20:00:00Z'), card: 2, ease: 4, interval: 12 }),
            expect.objectContaining({ card: 1, ease: 1, interval: -600, lastInterval: 9, ms: 3_000 }),
          ],
        },
      ],
      answers: [
        {
          card: 1_700_000_000_123,
          rating: 3,
          reviewedAt: '2026-12-23T10:00:00.000Z',
          durationMs: 4000,
          interval: 12,
          undoneAt: null,
          takenAt: null,
          refused: null,
        },
      ],
    });
    expect(res.text).not.toContain('secret-');
  });

  it('includes activity records for the user', async () => {
    await UserActivity.save({
      userId: fixtures.users.kevin.id,
      activityType: ActivityType.SEARCH,
      searchQuery: '猫',
      mediaName: 'Test Anime',
    });
    await UserActivity.save({
      userId: fixtures.users.kevin.id,
      activityType: ActivityType.ANKI_EXPORT,
      segmentId: 'seg000000999',
    });

    const res = await request(app).get('/v1/user/export');

    expect(res.status).toBe(200);
    expect(res.body.activity).toEqualUnordered([
      expect.objectContaining({ activityType: 'SEARCH', searchQuery: '猫' }),
      expect.objectContaining({ activityType: 'ANKI_EXPORT', segmentPublicId: 'seg000000999' }),
    ]);
  });

  it('includes collections with ordered segment IDs', async () => {
    const mediaFixtures = await loadFixtures(['mediaWithEpisode']);
    const media = mediaFixtures.media.testShow;
    const segA = await createTestSegment(media.id);
    const segB = await createTestSegment(media.id);
    const collection = await Collection.save(
      Collection.create({
        name: 'My Favorites',
        userId: fixtures.users.kevin.id,
        visibility: CollectionVisibility.PRIVATE,
      }),
    );

    await CollectionSegment.save({
      collectionId: collection.id,
      segmentId: segB.id,
      mediaId: media.id,
      position: 2,
    });
    await CollectionSegment.save({
      collectionId: collection.id,
      segmentId: segA.id,
      mediaId: media.id,
      position: 1,
    });

    const res = await request(app).get('/v1/user/export');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      collections: [{ name: 'My Favorites', segmentIds: [segA.id, segB.id] }],
    });
    expect(res.body.collections).toHaveLength(1);
  });

  it('includes reports for the user', async () => {
    const mediaFixtures = await loadFixtures(['singleMedia']);
    const media = mediaFixtures.media.testShow;

    await Report.save({
      source: ReportSource.USER,
      targetType: ReportTargetType.MEDIA,
      targetMediaId: media.id,
      reason: ReportReason.WRONG_METADATA,
      description: 'Wrong cover image',
      userId: fixtures.users.kevin.id,
    });

    const res = await request(app).get('/v1/user/export');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      reports: [{ reason: 'WRONG_METADATA', target: { type: 'MEDIA', mediaPublicId: media.publicId } }],
    });
    expect(res.body.reports).toHaveLength(1);
  });

  it('orders activity and reports by newest first', async () => {
    const mediaFixtures = await loadFixtures(['singleMedia']);
    const media = mediaFixtures.media.testShow;

    const oldActivity = await UserActivity.save({
      userId: fixtures.users.kevin.id,
      activityType: ActivityType.SEARCH,
      searchQuery: 'older',
    });
    const newActivity = await UserActivity.save({
      userId: fixtures.users.kevin.id,
      activityType: ActivityType.SEARCH,
      searchQuery: 'newer',
    });

    const oldReport = await Report.save({
      source: ReportSource.USER,
      targetType: ReportTargetType.MEDIA,
      targetMediaId: media.id,
      reason: ReportReason.WRONG_METADATA,
      userId: fixtures.users.kevin.id,
    });
    // Distinct reasons: UQ_Report_user_target_reason forbids the same user filing the same
    // reason against the same target twice, and what this test is about is the ordering.
    const newReport = await Report.save({
      source: ReportSource.USER,
      targetType: ReportTargetType.MEDIA,
      targetMediaId: media.id,
      reason: ReportReason.MISSING_EPISODES,
      userId: fixtures.users.kevin.id,
    });

    await TestDataSource.query('UPDATE "UserActivity" SET "created_at" = $1 WHERE "id" = $2', [
      '2026-01-01T00:00:00.000Z',
      oldActivity.id,
    ]);
    await TestDataSource.query('UPDATE "UserActivity" SET "created_at" = $1 WHERE "id" = $2', [
      '2026-01-02T00:00:00.000Z',
      newActivity.id,
    ]);
    await TestDataSource.query('UPDATE "Report" SET "created_at" = $1 WHERE "id" = $2', [
      '2026-01-01T00:00:00.000Z',
      oldReport.id,
    ]);
    await TestDataSource.query('UPDATE "Report" SET "created_at" = $1 WHERE "id" = $2', [
      '2026-01-02T00:00:00.000Z',
      newReport.id,
    ]);

    const res = await request(app).get('/v1/user/export');

    expect(res.status).toBe(200);
    expect(res.body.activity[0]).toMatchObject({ id: newActivity.id, searchQuery: 'newer' });
    expect(res.body.activity[1]).toMatchObject({ id: oldActivity.id, searchQuery: 'older' });
    expect(res.body.reports[0]).toMatchObject({ id: newReport.id });
    expect(res.body.reports[1]).toMatchObject({ id: oldReport.id });
  });

  it('does not include other users data', async () => {
    await UserActivity.save({
      userId: fixtures.users.david.id,
      activityType: ActivityType.SEARCH,
      searchQuery: 'david search',
    });
    await Collection.save(
      Collection.create({
        name: 'David Collection',
        userId: fixtures.users.david.id,
        visibility: CollectionVisibility.PRIVATE,
      }),
    );
    const mediaFixtures = await loadFixtures(['singleMedia']);
    const media = mediaFixtures.media.testShow;
    await Report.save({
      source: ReportSource.USER,
      targetType: ReportTargetType.MEDIA,
      targetMediaId: media.id,
      reason: ReportReason.WRONG_METADATA,
      userId: fixtures.users.david.id,
    });

    const res = await request(app).get('/v1/user/export');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      activity: [],
      collections: [],
      reports: [],
    });
  });

  it('loads fresh user preferences from DB (not stale auth object)', async () => {
    await User.update(
      { id: fixtures.users.kevin.id },
      {
        preferences: {
          searchHistory: { enabled: false },
          hiddenMedia: [{ mediaPublicId: 'fresh-load-marker' }],
        },
      },
    );

    fixtures.users.kevin.preferences = {};
    signInAs(app, fixtures.users.kevin);

    const res = await request(app).get('/v1/user/export');

    expect(res.status).toBe(200);
    expect(res.body.preferences).toEqual({
      searchHistory: { enabled: false },
      hiddenMedia: [{ mediaPublicId: 'fresh-load-marker' }],
    });
  });
});
