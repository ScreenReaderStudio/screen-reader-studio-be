import fs from 'fs';
import { createRequire } from 'module';

import { generateScreenReaderScript } from './screenReaderScript.js';

const require = createRequire(import.meta.url);
const axeScriptContent = fs.readFileSync(require.resolve('axe-core'), 'utf-8');
const koLocale = JSON.parse(fs.readFileSync(require.resolve('axe-core/locales/ko.json'), 'utf-8'));

async function runAxeAnalysis(page) {
  await page.addScriptTag({ content: axeScriptContent });

  return page.evaluate((locale) => {
    if (typeof axe === 'undefined') {
      throw new Error('axe-core를 사용할 수 없습니다.');
    }

    axe.configure({ locale });
    const options = {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'best-practice'] },
    };

    return axe.run(document, options);
  }, koLocale);
}

export async function analyzePage(page, screenReader) {
  const [screenReaderScript, accessibilityAnalysis] = await Promise.all([
    generateScreenReaderScript(page, screenReader),
    runAxeAnalysis(page),
  ]);

  return { screenReaderScript, accessibilityAnalysis };
}
