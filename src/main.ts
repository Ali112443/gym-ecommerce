import { bootstrapApplication } from '@angular/platform-browser';
import { App } from './app/app';
import { appConfig } from './app/pages/app.config/app.config';
import { getRuntimeConfigError, loadRuntimeConfig } from './app/runtime-config';

loadRuntimeConfig()
  .then((config) => {
    if (!config) {
      const message = getRuntimeConfigError() ?? 'Store configuration is missing.';
      const container = document.createElement('main');
      container.style.cssText = 'max-width:560px;margin:4rem auto;padding:1.5rem;font-family:sans-serif;border:1px solid #d64f58;border-radius:6px;';
      const title = document.createElement('h1');
      title.textContent = 'Store Configuration Required';
      const body = document.createElement('p');
      body.textContent = message;
      container.append(title, body);
      document.body.replaceChildren(container);
      return;
    }
    return bootstrapApplication(App, appConfig);
  })
  .catch((err) => console.error(err));
