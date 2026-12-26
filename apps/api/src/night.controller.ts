import { Controller, Get, Param, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { files, Page } from './page.js';

const page = new Page(
  '/night/',
  {
    ...files('public/night', ['index.html', 'style.css', 'rem.json']),
    ...files('dist/browser/night', ['night.js', 'minutes.js', 'rem.js', 'player.js', 'plan.js']),
    ...files('dist/browser/night', ['sound.js', 'watch.js', 'app.js', 'demo.js']),
  },
  {},
);

/** The page for the night. It asks the phone app that shows it, or /v1 with the browser's own login. */
@Controller('night')
export class NightPageController {
  @Get()
  index(@Req() request: Request, @Res() response: Response) {
    return page.index(request, response);
  }

  @Get(':version/:name')
  file(@Param('version') version: string, @Param('name') name: string, @Res() response: Response) {
    return page.file(version, name, response);
  }
}
