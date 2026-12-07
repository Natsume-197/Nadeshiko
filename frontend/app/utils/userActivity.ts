import {
  trackUserActivity as sdkTrackUserActivity,
  type NadeshikoClient,
  type TrackUserActivityData,
} from '@brigadasos/nadeshiko-sdk';
import { apiErrorStatus } from './apiError';
import { reportError, reportEvent } from './reportError';

export type UserActivityBody = NonNullable<TrackUserActivityData['body']>;
export type UserActivityType = UserActivityBody['activityType'];

const TELEMETRY_BY_TYPE: Record<UserActivityType, { transportEvent: string; errorTag: string }> = {
  SEARCH: {
    transportEvent: 'search_activity_failed',
    errorTag: 'search:track-activity-failed',
  },
  SEGMENT_PLAY: {
    transportEvent: 'play_activity_failed',
    errorTag: 'player:track-play-activity-failed',
  },
  ANKI_EXPORT: {
    transportEvent: 'anki_export_activity_failed',
    errorTag: 'anki:track-export-activity-failed',
  },
  SHARE: {
    transportEvent: 'share_activity_failed',
    errorTag: 'media:track-share-activity-failed',
  },
};

export async function trackActivity(sdk: NadeshikoClient, body: UserActivityBody): Promise<void> {
  const { transportEvent, errorTag } = TELEMETRY_BY_TYPE[body.activityType];
  try {
    // The flat SDK method only accepts body fields. Use its configured client to pass fetch options separately.
    await sdkTrackUserActivity({ client: sdk.client, body, keepalive: true, throwOnError: true });
  } catch (error: unknown) {
    // Status 0 means no response arrived; it does not establish that navigation cancelled the request.
    // Read it off the object: the class check misses the same error once it has crossed a bundle boundary.
    if (apiErrorStatus(error) === 0) {
      reportEvent(transportEvent, { reason: 'transport' });
      return;
    }
    reportError(errorTag, error);
  }
}
