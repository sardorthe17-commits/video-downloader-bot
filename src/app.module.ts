import { Module } from '@nestjs/common';
import { BotService } from './common/bot/bot.update';
import { AppController } from './app.controller';
import { ConfigModule } from '@nestjs/config'

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal:true
    })
  ],
  controllers: [AppController],
  providers: [BotService],
})
export class AppModule {}