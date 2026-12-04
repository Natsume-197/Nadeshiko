<script setup lang="ts">
import { NAV_MENU, type NavMenuGroup } from '~/utils/navMenu';

/** The header's dropdowns on wide screens: each entry an icon, a name and one line about it. */
const { t } = useI18n();
const localePath = useLocalePath();
const { hasPendingPoll } = useOpenPolls();

function groupHasDot(group: NavMenuGroup) {
  return hasPendingPoll.value && group.items.some((item) => item.pollDot);
}
</script>

<template>
  <template v-for="group in NAV_MENU" :key="group.key">
    <SearchDropdownContainer
      :dropdown-id="`nd-nav-${group.key}`"
      dropdown-container-class="absolute top-full left-0 z-50 mt-3 w-80 p-1.5"
    >
      <template #default>
        <SearchDropdownMainButton
          :dropdown-id="`nd-nav-${group.key}`"
          :test-id="`nav-menu-${group.key}`"
          dropdown-button-class="relative inline-flex items-center gap-1 text-sm font-semibold text-white transition-all duration-200 hover:text-opacity-80"
        >
          {{ t(`navbar.menu.${group.key}`) }}
          <ClientOnly>
            <span v-if="groupHasDot(group)" class="absolute -right-2 top-0 size-1.5 rounded-full bg-white" />
          </ClientOnly>
        </SearchDropdownMainButton>
      </template>
      <template #content>
        <NuxtLink
          v-for="item in group.items"
          :key="item.key"
          :to="localePath(item.to)"
          :data-testid="item.testId"
          class="flex items-start gap-3 rounded-lg px-3 py-2.5 transition hover:bg-surface-hover"
        >
          <UiBaseIcon :path="item.icon" w="w-5" h="h-5" size="20" class="mt-0.5 shrink-0 text-ink-muted" />
          <span class="min-w-0">
            <span class="flex items-center gap-1.5 text-sm font-semibold text-ink">
              {{ t(`navbar.buttons.${item.key}`) }}
              <ClientOnly>
                <span v-if="item.pollDot && hasPendingPoll" class="size-1.5 rounded-full bg-brand" />
              </ClientOnly>
            </span>
            <span class="block text-xs text-ink-muted">{{ t(`navbar.descriptions.${item.key}`) }}</span>
          </span>
        </NuxtLink>
      </template>
    </SearchDropdownContainer>
  </template>
</template>
