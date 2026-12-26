import { Controller, Get, Param, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { files, Page } from './page.js';

const page = new Page(
  '/night/',
  {
    ...files('public/night', ['index.html', 'style.css', 'rem.json']),
    ...files('dist/browser/night', ['night.js', 'minutes.js', 'rem.js', 'player.js', 'plan.js']),
    ...files('dist/browser/night', ['sound.js', 'watch.js', 'demo.js']),
  },
  {},
);

/** The page for the night. It asks /v1 as the person who is signed in to this browser. */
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
