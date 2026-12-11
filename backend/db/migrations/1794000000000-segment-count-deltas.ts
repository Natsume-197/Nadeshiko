import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Replace the two per-row `SELECT COUNT(*)` scans inside `update_segment_counts()` with O(1) deltas.
 * The trigger already maintained `dialogue_duration_ms` and translation counts by delta; keeping `num_segments`
 * on the same path avoids scanning tens of thousands of segments per row during ingests and translation backfills,
 * and collapses the two `"Media"` updates into one.
 */
export class SegmentCountDeltas1794000000000 implements MigrationInterface {
  name = 'SegmentCountDeltas1794000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION update_segment_counts() RETURNS trigger AS $$
      DECLARE
        v_media_id int;
        v_episode int;
        v_old_active boolean;
        v_new_active boolean;
        v_count_delta int := 0;
        v_dur_delta bigint := 0;
        v_en_h_delta int := 0;
        v_en_m_delta int := 0;
        v_es_h_delta int := 0;
        v_es_m_delta int := 0;
        v_old_dur bigint;
        v_new_dur bigint;
      BEGIN
        v_old_active := (TG_OP != 'INSERT' AND OLD.status != 'DELETED');
        v_new_active := (TG_OP != 'DELETE' AND NEW.status != 'DELETED');

        -- Cross-media move: apply old row subtraction to OLD.media_id and new row addition to NEW.media_id.
        IF TG_OP = 'UPDATE' AND OLD.media_id IS DISTINCT FROM NEW.media_id THEN
          IF v_old_active THEN
            v_old_dur := GREATEST(OLD.end_time_ms - OLD.start_time_ms, 0);
            UPDATE "Episode"
            SET num_segments = GREATEST(num_segments - 1, 0)
            WHERE media_id = OLD.media_id AND episode_number = OLD.episode;

            UPDATE "Media" SET
              num_segments = GREATEST(num_segments - 1, 0),
              dialogue_duration_ms = GREATEST(dialogue_duration_ms - v_old_dur, 0),
              en_human_count = GREATEST(en_human_count - CASE WHEN OLD.content_english != '' AND NOT OLD.content_english_mt THEN 1 ELSE 0 END, 0),
              en_machine_count = GREATEST(en_machine_count - CASE WHEN OLD.content_english_mt THEN 1 ELSE 0 END, 0),
              es_human_count = GREATEST(es_human_count - CASE WHEN OLD.content_spanish != '' AND NOT OLD.content_spanish_mt THEN 1 ELSE 0 END, 0),
              es_machine_count = GREATEST(es_machine_count - CASE WHEN OLD.content_spanish_mt THEN 1 ELSE 0 END, 0)
            WHERE id = OLD.media_id;
          END IF;

          IF v_new_active THEN
            v_new_dur := GREATEST(NEW.end_time_ms - NEW.start_time_ms, 0);
            UPDATE "Episode"
            SET num_segments = num_segments + 1
            WHERE media_id = NEW.media_id AND episode_number = NEW.episode;

            UPDATE "Media" SET
              num_segments = num_segments + 1,
              dialogue_duration_ms = dialogue_duration_ms + v_new_dur,
              en_human_count = en_human_count + CASE WHEN NEW.content_english != '' AND NOT NEW.content_english_mt THEN 1 ELSE 0 END,
              en_machine_count = en_machine_count + CASE WHEN NEW.content_english_mt THEN 1 ELSE 0 END,
              es_human_count = es_human_count + CASE WHEN NEW.content_spanish != '' AND NOT NEW.content_spanish_mt THEN 1 ELSE 0 END,
              es_machine_count = es_machine_count + CASE WHEN NEW.content_spanish_mt THEN 1 ELSE 0 END
            WHERE id = NEW.media_id;
          END IF;

          RETURN NULL;
        END IF;

        IF TG_OP = 'DELETE' THEN
          v_media_id := OLD.media_id;
          v_episode := OLD.episode;
        ELSE
          v_media_id := NEW.media_id;
          v_episode := NEW.episode;
        END IF;

        v_count_delta := (CASE WHEN v_new_active THEN 1 ELSE 0 END) - (CASE WHEN v_old_active THEN 1 ELSE 0 END);

        -- Update episode segment count in O(1), skipping completely when only translations/timings changed.
        IF TG_OP = 'UPDATE' AND OLD.episode IS DISTINCT FROM NEW.episode THEN
          IF v_old_active THEN
            UPDATE "Episode"
            SET num_segments = GREATEST(num_segments - 1, 0)
            WHERE media_id = v_media_id AND episode_number = OLD.episode;
          END IF;
          IF v_new_active THEN
            UPDATE "Episode"
            SET num_segments = num_segments + 1
            WHERE media_id = v_media_id AND episode_number = NEW.episode;
          END IF;
        ELSIF v_count_delta != 0 THEN
          UPDATE "Episode"
          SET num_segments = GREATEST(num_segments + v_count_delta, 0)
          WHERE media_id = v_media_id AND episode_number = v_episode;
        END IF;

        IF v_old_active THEN
          v_dur_delta := v_dur_delta - GREATEST(OLD.end_time_ms - OLD.start_time_ms, 0);
          IF OLD.content_english != '' AND NOT OLD.content_english_mt THEN v_en_h_delta := v_en_h_delta - 1; END IF;
          IF OLD.content_english_mt THEN v_en_m_delta := v_en_m_delta - 1; END IF;
          IF OLD.content_spanish != '' AND NOT OLD.content_spanish_mt THEN v_es_h_delta := v_es_h_delta - 1; END IF;
          IF OLD.content_spanish_mt THEN v_es_m_delta := v_es_m_delta - 1; END IF;
        END IF;

        IF v_new_active THEN
          v_dur_delta := v_dur_delta + GREATEST(NEW.end_time_ms - NEW.start_time_ms, 0);
          IF NEW.content_english != '' AND NOT NEW.content_english_mt THEN v_en_h_delta := v_en_h_delta + 1; END IF;
          IF NEW.content_english_mt THEN v_en_m_delta := v_en_m_delta + 1; END IF;
          IF NEW.content_spanish != '' AND NOT NEW.content_spanish_mt THEN v_es_h_delta := v_es_h_delta + 1; END IF;
          IF NEW.content_spanish_mt THEN v_es_m_delta := v_es_m_delta + 1; END IF;
        END IF;

        IF v_count_delta != 0 OR v_dur_delta != 0 OR v_en_h_delta != 0 OR v_en_m_delta != 0 OR v_es_h_delta != 0 OR v_es_m_delta != 0 THEN
          UPDATE "Media" SET
            num_segments = GREATEST(num_segments + v_count_delta, 0),
            dialogue_duration_ms = GREATEST(dialogue_duration_ms + v_dur_delta, 0),
            en_human_count = GREATEST(en_human_count + v_en_h_delta, 0),
            en_machine_count = GREATEST(en_machine_count + v_en_m_delta, 0),
            es_human_count = GREATEST(es_human_count + v_es_h_delta, 0),
            es_machine_count = GREATEST(es_machine_count + v_es_m_delta, 0)
          WHERE id = v_media_id;
        END IF;

        RETURN NULL;
      END;
      $$ LANGUAGE plpgsql
    `);

    await queryRunner.query(`DROP TRIGGER IF EXISTS trg_segment_count_update ON "Segment"`);
    await queryRunner.query(`
      CREATE TRIGGER trg_segment_count_update
        AFTER UPDATE OF media_id, episode, status, content_english, content_english_mt, content_spanish, content_spanish_mt, start_time_ms, end_time_ms
        ON "Segment"
        FOR EACH ROW
        WHEN (
          OLD.media_id IS DISTINCT FROM NEW.media_id
          OR OLD.episode IS DISTINCT FROM NEW.episode
          OR OLD.status IS DISTINCT FROM NEW.status
          OR OLD.content_english IS DISTINCT FROM NEW.content_english
          OR OLD.content_english_mt IS DISTINCT FROM NEW.content_english_mt
          OR OLD.content_spanish IS DISTINCT FROM NEW.content_spanish
          OR OLD.content_spanish_mt IS DISTINCT FROM NEW.content_spanish_mt
          OR OLD.start_time_ms IS DISTINCT FROM NEW.start_time_ms
          OR OLD.end_time_ms IS DISTINCT FROM NEW.end_time_ms
        )
        EXECUTE FUNCTION update_segment_counts()
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION update_segment_counts() RETURNS trigger AS $$
      DECLARE
        v_media_id int;
        v_episode int;
        v_old_active boolean;
        v_new_active boolean;
        v_dur_delta bigint := 0;
        v_en_h_delta int := 0;
        v_en_m_delta int := 0;
        v_es_h_delta int := 0;
        v_es_m_delta int := 0;
      BEGIN
        IF TG_OP = 'DELETE' THEN
          v_media_id := OLD.media_id;
          v_episode := OLD.episode;
        ELSE
          v_media_id := NEW.media_id;
          v_episode := NEW.episode;
        END IF;

        UPDATE "Episode"
        SET num_segments = (
          SELECT COUNT(*) FROM "Segment"
          WHERE media_id = v_media_id AND episode = v_episode AND status != 'DELETED'
        )
        WHERE media_id = v_media_id AND episode_number = v_episode;

        UPDATE "Media"
        SET num_segments = (
          SELECT COUNT(*) FROM "Segment"
          WHERE media_id = v_media_id AND status != 'DELETED'
        )
        WHERE id = v_media_id;

        v_old_active := (TG_OP != 'INSERT' AND OLD.status != 'DELETED');
        v_new_active := (TG_OP != 'DELETE' AND NEW.status != 'DELETED');

        IF v_old_active THEN
          v_dur_delta := v_dur_delta - GREATEST(OLD.end_time_ms - OLD.start_time_ms, 0);
          IF OLD.content_english != '' AND NOT OLD.content_english_mt THEN v_en_h_delta := v_en_h_delta - 1; END IF;
          IF OLD.content_english_mt THEN v_en_m_delta := v_en_m_delta - 1; END IF;
          IF OLD.content_spanish != '' AND NOT OLD.content_spanish_mt THEN v_es_h_delta := v_es_h_delta - 1; END IF;
          IF OLD.content_spanish_mt THEN v_es_m_delta := v_es_m_delta - 1; END IF;
        END IF;

        IF v_new_active THEN
          v_dur_delta := v_dur_delta + GREATEST(NEW.end_time_ms - NEW.start_time_ms, 0);
          IF NEW.content_english != '' AND NOT NEW.content_english_mt THEN v_en_h_delta := v_en_h_delta + 1; END IF;
          IF NEW.content_english_mt THEN v_en_m_delta := v_en_m_delta + 1; END IF;
          IF NEW.content_spanish != '' AND NOT NEW.content_spanish_mt THEN v_es_h_delta := v_es_h_delta + 1; END IF;
          IF NEW.content_spanish_mt THEN v_es_m_delta := v_es_m_delta + 1; END IF;
        END IF;

        IF v_dur_delta != 0 OR v_en_h_delta != 0 OR v_en_m_delta != 0 OR v_es_h_delta != 0 OR v_es_m_delta != 0 THEN
          UPDATE "Media" SET
            dialogue_duration_ms = dialogue_duration_ms + v_dur_delta,
            en_human_count = en_human_count + v_en_h_delta,
            en_machine_count = en_machine_count + v_en_m_delta,
            es_human_count = es_human_count + v_es_h_delta,
            es_machine_count = es_machine_count + v_es_m_delta
          WHERE id = v_media_id;
        END IF;

        RETURN NULL;
      END;
      $$ LANGUAGE plpgsql
    `);

    await queryRunner.query(`DROP TRIGGER IF EXISTS trg_segment_count_update ON "Segment"`);
    await queryRunner.query(`
      CREATE TRIGGER trg_segment_count_update
        AFTER UPDATE OF status, content_english, content_english_mt, content_spanish, content_spanish_mt, start_time_ms, end_time_ms
        ON "Segment"
        FOR EACH ROW
        WHEN (
          OLD.status IS DISTINCT FROM NEW.status
          OR OLD.content_english IS DISTINCT FROM NEW.content_english
          OR OLD.content_english_mt IS DISTINCT FROM NEW.content_english_mt
          OR OLD.content_spanish IS DISTINCT FROM NEW.content_spanish
          OR OLD.content_spanish_mt IS DISTINCT FROM NEW.content_spanish_mt
          OR OLD.start_time_ms IS DISTINCT FROM NEW.start_time_ms
          OR OLD.end_time_ms IS DISTINCT FROM NEW.end_time_ms
        )
        EXECUTE FUNCTION update_segment_counts()
    `);
  }
}
