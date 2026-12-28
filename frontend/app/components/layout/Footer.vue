<script setup lang="ts">
import { DISCORD_INVITE_URL } from '#shared/utils/socialLinks';
const config = useRuntimeConfig();
const localePath = useLocalePath();
</script>

<template>
  <footer class="border-t border-hairline bg-background yomitan-ignore">
    <div class="nd-page px-6 py-4 md:py-6">
      <div class="flex flex-col items-center gap-4 sm:flex-row sm:justify-between">
        <!-- The whole line is the link, not just the version: the name, the
             version and the years read as one label, and half of it being a
             target made the other half look inert. -->
        <p class="text-sm text-gray-500 dark:text-gray-300 whitespace-nowrap">
          <NuxtLink
            :to="localePath('/changelog')"
            class="transition-colors duration-300 hover:text-brand"
            :title="$t('navbar.buttons.changelog')"
          >
            Nadeshiko {{ $t('home.version', { version: config.public.appVersion }) }} | 2024 - {{ getCurrentYear() }}
          </NuxtLink>
        </p>

        <div class="flex flex-wrap justify-center -mx-4">
          <NuxtLink
            :to="localePath('/about')"
            class="mx-4 text-sm text-gray-600 transition-colors duration-300 hover:text-red-500 dark:text-gray-300 dark:hover:text-red-400"
          >
            {{ $t('navbar.buttons.about') }}
          </NuxtLink>

          <NuxtLink
            :to="localePath('/privacy')"
            class="mx-4 text-sm text-gray-600 transition-colors duration-300 hover:text-red-500 dark:text-gray-300 dark:hover:text-red-400"
          >
            {{ $t('navbar.buttons.privacy') }}
          </NuxtLink>

          <NuxtLink
            :to="localePath('/terms-and-conditions')"
            class="mx-4 text-sm text-gray-600 transition-colors duration-300 hover:text-red-500 dark:text-gray-300 dark:hover:text-red-400"
          >
            {{ $t('navbar.buttons.terms') }}
          </NuxtLink>

          <NuxtLink
            :to="localePath('/dmca')"
            class="mx-4 text-sm text-gray-600 transition-colors duration-300 hover:text-red-500 dark:text-gray-300 dark:hover:text-red-400"
          >
            {{ $t('navbar.buttons.dmca') }}
          </NuxtLink>

          <NuxtLink
            :to="localePath('/sources')"
            data-testid="footer-sources"
            class="mx-4 text-sm text-gray-600 transition-colors duration-300 hover:text-red-500 dark:text-gray-300 dark:hover:text-red-400"
          >
            {{ $t('navbar.buttons.sources') }}
          </NuxtLink>
        </div>

        <div class="flex -mx-2">
          <!-- biome-ignore lint/a11y/useAnchorContent: aria-label names the link; Biome 2.6 misses it in Vue templates -->
          <a
            :href="DISCORD_INVITE_URL"
            class="mx-2 text-gray-600 transition-colors duration-300 dark:text-gray-300 hover:text-brand"
            target="_blank"
            aria-label="Discord"
          >
            <UiDiscordIcon class="size-5 fill-white" />
          </a>
          <!-- biome-ignore lint/a11y/useAnchorContent: aria-label names the link; Biome 2.6 misses it in Vue templates -->
          <a
            href="https://github.com/Natsume-197/Nadeshiko"
            class="mx-2 text-gray-600 transition-colors duration-300 dark:text-gray-300 hover:text-brand"
            target="_blank"
            aria-label="Github"
          >
            <svg aria-hidden="true" class="w-5 h-5 fill-white" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path
                d="M12.026 2C7.13295 1.99937 2.96183 5.54799 2.17842 10.3779C1.395 15.2079 4.23061 19.893 8.87302 21.439C9.37302 21.529 9.55202 21.222 9.55202 20.958C9.55202 20.721 9.54402 20.093 9.54102 19.258C6.76602 19.858 6.18002 17.92 6.18002 17.92C5.99733 17.317 5.60459 16.7993 5.07302 16.461C4.17302 15.842 5.14202 15.856 5.14202 15.856C5.78269 15.9438 6.34657 16.3235 6.66902 16.884C6.94195 17.3803 7.40177 17.747 7.94632 17.9026C8.49087 18.0583 9.07503 17.99 9.56902 17.713C9.61544 17.207 9.84055 16.7341 10.204 16.379C7.99002 16.128 5.66202 15.272 5.66202 11.449C5.64973 10.4602 6.01691 9.5043 6.68802 8.778C6.38437 7.91731 6.42013 6.97325 6.78802 6.138C6.78802 6.138 7.62502 5.869 9.53002 7.159C11.1639 6.71101 12.8882 6.71101 14.522 7.159C16.428 5.868 17.264 6.138 17.264 6.138C17.6336 6.97286 17.6694 7.91757 17.364 8.778C18.0376 9.50423 18.4045 10.4626 18.388 11.453C18.388 15.286 16.058 16.128 13.836 16.375C14.3153 16.8651 14.5612 17.5373 14.511 18.221C14.511 19.555 14.499 20.631 14.499 20.958C14.499 21.225 14.677 21.535 15.186 21.437C19.8265 19.8884 22.6591 15.203 21.874 10.3743C21.089 5.54565 16.9181 1.99888 12.026 2Z"
              ></path>
            </svg>
          </a>
        </div>
      </div>
    </div>
  </footer>
</template>
