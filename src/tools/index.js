import { Registry } from './registry.js';
import { fileTools } from './files.js';
import { webTools } from './web.js';
import { searchTools } from './search.js';
import { execTools } from './exec.js';
import { utilTools } from './util.js';
import { agenticTools } from './agentic.js';

export function builtinRegistry() {
  return new Registry().addAll([...utilTools, ...searchTools, ...webTools, ...fileTools, ...execTools, ...agenticTools]);
}
export { Registry };
