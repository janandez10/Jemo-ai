import { Registry } from './registry.js';
import { fileTools } from './files.js';
import { webTools } from './web.js';
import { execTools } from './exec.js';
import { utilTools } from './util.js';
import { agenticTools } from './agentic.js';

export function builtinRegistry() {
  return new Registry().addAll([...utilTools, ...webTools, ...fileTools, ...execTools, ...agenticTools]);
}
export { Registry };
