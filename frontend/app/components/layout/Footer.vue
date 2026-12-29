<script setup lang="ts">
import { DISCORD_INVITE_URL } from '#shared/utils/socialLinks';
const config = useRuntimeConfig();
const localePath = useLocalePath();

/** `long` names go after the short ones on a phone, so the short ones fill a row instead of leaving steps. */
const LINKS = [
  { path: '/about', label: 'navbar.buttons.about', testid: 'footer-about' },
  { path: '/privacy', label: 'navbar.buttons.privacy', testid: 'footer-privacy', long: true },
  { path: '/terms-and-conditions', label: 'navbar.buttons.terms', testid: 'footer-terms', long: true },
  { path: '/dmca', label: 'navbar.buttons.dmca', testid: 'footer-dmca' },
  { path: '/sources', label: 'navbar.buttons.sources', testid: 'footer-sources' },
];
</script>

<template>
  <footer class="border-t border-hairline bg-background yomitan-ignore">
    <div class="nd-page px-4 pt-5 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-4 md:py-6">
      <!-- On a phone: the name with the socials across from it, the links as wrapped text, then the version as a small
           print. The links and the version keep off the right edge, where the floating buttons sit. From `sm`, one line
           with the version first. -->
      <div class="flex flex-wrap items-center gap-x-4 sm:flex-nowrap sm:justify-between sm:gap-4">
        <NuxtLink
          :to="localePath('/')"
          class="order-1 mr-auto inline-flex min-h-11 items-center gap-2.5 text-base font-semibold text-ink sm:hidden"
        >
          <img src="/logo-38d6e06a.webp" class="h-7 rounded-semi" alt="" />
          Nadeshiko
        </NuxtLink>

        <!-- The whole line is the link, not just the version: the name, the
             version and the years read as one label, and half of it being a
             target made the other half look inert. -->
        <p class="order-4 w-full text-xs text-ink-faint whitespace-nowrap sm:order-none sm:w-auto sm:text-sm sm:text-gray-500 sm:dark:text-gray-300">
          <NuxtLink
            :to="localePath('/changelog')"
            class="inline-flex min-h-11 items-center transition-colors duration-300 hover:text-brand sm:inline sm:min-h-0"
            :title="$t('navbar.buttons.changelog')"
          >
            <span class="hidden sm:inline">Nadeshiko&nbsp;</span>{{ $t('home.version', { version: config.public.appVersion }) }} | 2024 - {{ getCurrentYear() }}
          </NuxtLink>
        </p>

        <div class="order-3 mt-2 flex w-full flex-wrap gap-x-5 pr-20 sm:order-none sm:-mx-4 sm:mt-0 sm:w-auto sm:justify-center sm:gap-x-0 sm:pr-0">
          <NuxtLink
            v-for="link in LINKS"
            :key="link.path"
            :to="localePath(link.path)"
            :data-testid="link.testid"
            class="inline-flex min-h-11 items-center text-sm text-ink-muted transition-colors duration-300 hover:text-red-500 dark:hover:text-red-400 sm:mx-4 sm:min-h-0 sm:text-gray-600 sm:dark:text-gray-300"
            :class="{ 'max-sm:order-1': link.long }"
          >
            {{ $t(link.label) }}
          </NuxtLink>
        </div>

        <div class="order-2 -mr-2.5 flex sm:order-none sm:-mx-2">
          <a
            :href="DISCORD_INVITE_URL"
            class="inline-flex size-11 items-center justify-center text-ink-muted transition-colors duration-300 hover:text-brand sm:mx-2 sm:size-auto sm:text-gray-600 sm:dark:text-gray-300"
            target="_blank"
            aria-label="Discord"
          >
            <UiDiscordIcon class="size-6 fill-current sm:size-5 sm:fill-white" />
          </a>
          <!-- biome-ignore lint/a11y/useAnchorContent: aria-label names the link; Biome 2.6 misses it in Vue templates -->
          <a
            href="https://github.com/Natsume-197/Nadeshiko"
            class="inline-flex size-11 items-center justify-center text-ink-muted transition-colors duration-300 hover:text-brand sm:mx-2 sm:size-auto sm:text-gray-600 sm:dark:text-gray-300"
            target="_blank"
            aria-label="GitHub"
          >
            <svg aria-hidden="true" class="size-6 fill-current sm:size-5 sm:fill-white" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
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
