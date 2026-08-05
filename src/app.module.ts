import { Module } from '@nestjs/common';
import { BotService } from './common/bot/bot.update';
import { ConfigModule } from '@nestjs/config'
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal:true
    })
  ],
  providers: [BotService],
})
export class AppModule {}
