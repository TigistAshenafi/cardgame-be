import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  app.enableCors({
    origin: 'http://localhost', // frontend URL
    credentials: true, // if sending cookies
  });

  await app.listen(3000);
}
void bootstrap();
