import {defineConfig} from '@playwright/test';
export default defineConfig({
 testDir:'./browser-tests',testMatch:'*.spec.mjs',workers:1,retries:0,
 outputDir:'test-results/browser-artifacts',
 timeout:120000,expect:{timeout:15000},
 reporter:[['line'],['json',{outputFile:process.env.LOCAT_BROWSER_REPORT??'test-results/browser-results.json'}]],
 use:{browserName:process.env.LOCAT_BROWSER_ENGINE==='firefox'?'firefox':'chromium',headless:true,launchOptions:process.env.LOCAT_BROWSER_ENGINE==='firefox'?{firefoxUserPrefs:{'media.volume_scale':'0.0','accessibility.typeaheadfind.enablesound':false}}:{args:['--mute-audio']},serviceWorkers:'block',actionTimeout:15000,navigationTimeout:20000},
});
