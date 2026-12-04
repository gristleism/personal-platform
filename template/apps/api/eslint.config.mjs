import base from '../../platform/eslint.config.base.mjs';

export default base(import.meta.dirname, { defaultProject: ['vitest.config.ts'] });
