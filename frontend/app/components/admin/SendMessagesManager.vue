<script setup lang="ts">
import { mdiRefresh } from '@mdi/js';
import AdminAnnouncementEditor from './AnnouncementEditor.vue';
import AdminEmailBroadcastsTab from './EmailBroadcastsTab.vue';
import AdminNotificationSendPanel from './NotificationSendPanel.vue';
import AdminUiPageHeader from './ui/PageHeader.vue';
import AdminUiTabs, { type AdminTab } from './ui/Tabs.vue';

/** Everything an admin sends by hand, one tab per place it lands: the bar above the site, the bell, the inbox. */
type Tab = 'banner' | 'notification' | 'email';
const TABS: readonly Tab[] = ['banner', 'notification', 'email'];

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const localePath = useLocalePath();

const isTab = (value: unknown): value is Tab => typeof value === 'string' && (TABS as readonly string[]).includes(value);

const activeTab = ref<Tab>(isTab(route.query.tab) ? route.query.tab : 'banner');
const panelRef = ref<{ refresh: () => Promise<void> } | null>(null);

const tabs = computed<AdminTab<Tab>[]>(() =>
  TABS.map((value) => ({ value, label: t(`adminMessages.tabs.${value}`) })),
);

function selectTab(tab: Tab) {
  activeTab.value = tab;
  if (route.query.tab !== tab) {
    // The notification form reads `userId` once; a tab change drops it so it is not re-applied later.
    const { userId: _userId, username: _username, ...rest } = route.query;
    void router.replace({ query: { ...rest, tab } });
  }
}

/** A campaign's per-recipient log lives in the email log. */
function openCampaignLog(campaignKey: string) {
  void navigateTo(localePath({ path: '/admin/emails', query: { campaign: campaignKey } }));
}

watch(
  () => route.query.tab,
  (tab) => {
    if (isTab(tab)) activeTab.value = tab;
  },
);
</script>

<template>
  <div data-testid="admin-send" class="space-y-5">
    <AdminUiPageHeader :title="t('adminMessages.sendTitle')">
      <template v-if="activeTab !== 'banner'" #actions>
        <button type="button" class="nd-btn !h-8 !text-sm" @click="panelRef?.refresh()">
          <UiBaseIcon :path="mdiRefresh" :size="15" w="w-4" h="h-4" />
          <span>{{ t('adminLayout.reload') }}</span>
        </button>
      </template>
    </AdminUiPageHeader>

    <AdminUiTabs :model-value="activeTab" :tabs="tabs" testid-prefix="send-tab" @update:model-value="selectTab" />

    <Suspense>
      <AdminAnnouncementEditor v-if="activeTab === 'banner'" embedded />
      <AdminNotificationSendPanel v-else-if="activeTab === 'notification'" ref="panelRef" />
      <AdminEmailBroadcastsTab v-else ref="panelRef" @open-campaign-log="openCampaignLog" />
    </Suspense>
  </div>
</template>
