import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { Telegraf, Markup } from 'telegraf';
import ytDlp from 'yt-dlp-exec';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { getTelegramKey } from '../config/telegram-key';

@Injectable()
export class BotService implements OnModuleInit, OnModuleDestroy {
  private bot: Telegraf;

  // Foydalanuvchi sifat tanlaguncha, havolani shu yerda vaqtincha saqlaymiz
  private pendingUrls = new Map<number, string>();

  constructor() {
    this.bot = new Telegraf(getTelegramKey(), {
      handlerTimeout: Infinity,
    });
  }

  onModuleInit() {
    this.initBot();
  }

  onModuleDestroy() {
    this.bot.stop('SIGINT');
  }

  private initBot() {
    this.bot.start((ctx) => ctx.reply('Salom! Menga video havolasini yuboring.'));

    // 1) Havola kelganda — sifat tanlash tugmalarini chiqaramiz
    this.bot.on('text', async (ctx) => {
      const url = ctx.message.text.trim();
      if (!url.startsWith('http')) return;

      this.pendingUrls.set(ctx.from.id, url);

      await ctx.reply(
        '🎬 Qaysi sifatda yuklab olay?',
        Markup.inlineKeyboard([
          [
            Markup.button.callback('1080p', 'quality_1080'),
            Markup.button.callback('720p', 'quality_720'),
            Markup.button.callback('480p', 'quality_480'),
          ],
          [Markup.button.callback('🎵 Audio (MP3)', 'quality_audio')],
        ]),
      );
    });

    // 2) Tugma bosilganda — o'sha sifatda (yoki audio) yuklab, yuboramiz
    this.bot.action(/quality_(\d+|audio)/, async (ctx) => {
      const choice = ctx.match[1]; // '1080' | '720' | '480' | 'audio'
      const url = this.pendingUrls.get(ctx.from.id);

      await ctx.answerCbQuery();

      if (!url) {
        await ctx.reply('❌ Havola topilmadi, iltimos qaytadan yuboring.');
        return;
      }

      this.pendingUrls.delete(ctx.from.id);
      try {
        await ctx.editMessageText(
          choice === 'audio' ? '⏳ Audio (MP3) yuklanmoqda...' : `⏳ ${choice}p sifatida yuklanmoqda...`,
        );
      } catch (e) {}

      if (choice === 'audio') {
        await this.downloadAudioAndSend(ctx, url);
      } else {
        await this.downloadAndSend(ctx, url, choice);
      }
    });

    this.bot.launch();
    console.log('✅ Bot ishga tushdi!');
  }

  // Render'da "Secret File" sifatida yuklangan bo'lsa /etc/secrets/cookies.txt'dan,
  // aks holda (lokal kompyuterda) loyiha papkasidagi cookies.txt'dan o'qiydi
  private getCookiesPath(): string {
    const renderSecretPath = '/etc/secrets/cookies.txt';
    if (fs.existsSync(renderSecretPath)) {
      return renderSecretPath;
    }
    return path.join(process.cwd(), 'cookies.txt');
  }

  private async getVideoInfo(url: string): Promise<{ title: string; description: string }> {
    try {
      const info: any = await ytDlp(url, {
        dumpSingleJson: true,
        noCheckCertificate: true,
        addHeader: 'user-agent:Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/116.0.0.0 Safari/537.36',
        cookies: this.getCookiesPath(),
        jsRuntimes: 'node',
        remoteComponents: 'ejs:github',
      } as any);
      return {
        title: info?.title || '',
        description: info?.description || '',
      };
    } catch (e) {
      console.error('Video ma\'lumotini olishda xato:', e);
      return { title: '', description: '' };
    }
  }

  // Telegram caption limiti — 1024 belgi
  private buildCaption(title: string, description: string, suffix: string): string {
    const header = title ? `📌 ${title}\n\n` : '';
    const footer = `\n\n✅ ${suffix}`;
    const maxDescLength = 1024 - header.length - footer.length;
    const desc =
      description.length > maxDescLength
        ? description.slice(0, Math.max(0, maxDescLength - 3)) + '...'
        : description;
    return (header + desc + footer).slice(0, 1024);
  }

  private async downloadAndSend(ctx: any, url: string, height: string) {
    const fileName = `video-${Date.now()}.mp4`;
    const filePath = path.join(os.tmpdir(), fileName);

    try {
      const result = await ytDlp(url, {
        output: filePath,
        format: `bestvideo[height<=${height}][ext=mp4]+bestaudio[ext=m4a]/best[height<=${height}][ext=mp4]/best[height<=${height}]`,
        mergeOutputFormat: 'mp4',
        noCheckCertificate: true,
        addHeader: 'user-agent:Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/116.0.0.0 Safari/537.36',
        cookies: this.getCookiesPath(),
        jsRuntimes: 'node',
        remoteComponents: 'ejs:github',
      } as any);
      console.log('yt-dlp natijasi:', result);

      if (fs.existsSync(filePath)) {
        const stats = fs.statSync(filePath);
        const fileSizeInMB = stats.size / (1024 * 1024);

        if (fileSizeInMB > 50) {
          await ctx.reply(`❌ Fayl hajmi juda katta: ${fileSizeInMB.toFixed(1)} MB. Bot limiti 50 MB.`);
        } else {
          const { title, description } = await this.getVideoInfo(url);
          const caption = this.buildCaption(title, description, `Marhamat! (${height}p)`);
          await ctx.replyWithVideo(
            { source: fs.createReadStream(filePath) },
            { caption },
          );
        }
      } else {
        console.error('Fayl topilmadi:', filePath);
        await ctx.reply('❌ Video fayli yaratilmadi. Ehtimol ffmpeg o‘rnatilmagan yoki format mos kelmadi.');
      }
    } catch (error) {
      console.error('Batafsil xato:', error);
      await ctx.reply('❌ Yuklashda xatolik yuz berdi. Havola noto‘g‘ri yoki video o‘chirilgan.');
    } finally {
      setTimeout(() => {
        if (fs.existsSync(filePath)) {
          try { fs.unlinkSync(filePath); } catch (e) {}
        }
      }, 15000);
    }
  }

  private async downloadAudioAndSend(ctx: any, url: string) {
    const fileName = `audio-${Date.now()}.mp3`;
    const filePath = path.join(os.tmpdir(), fileName);

    try {
      const result = await ytDlp(url, {
        output: filePath,
        extractAudio: true,
        audioFormat: 'mp3',
        format: 'bestaudio',
        noCheckCertificate: true,
        addHeader: 'user-agent:Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/116.0.0.0 Safari/537.36',
        cookies: this.getCookiesPath(),
        jsRuntimes: 'node',
        remoteComponents: 'ejs:github',
      } as any);
      console.log('yt-dlp natijasi (audio):', result);

      if (fs.existsSync(filePath)) {
        const stats = fs.statSync(filePath);
        const fileSizeInMB = stats.size / (1024 * 1024);

        if (fileSizeInMB > 50) {
          await ctx.reply(`❌ Fayl hajmi juda katta: ${fileSizeInMB.toFixed(1)} MB. Bot limiti 50 MB.`);
        } else {
          const { title, description } = await this.getVideoInfo(url);
          const caption = this.buildCaption(title, description, 'Marhamat! (Audio)');
          await ctx.replyWithAudio(
            { source: fs.createReadStream(filePath) },
            { caption },
          );
        }
      } else {
        console.error('Fayl topilmadi:', filePath);
        await ctx.reply('❌ Audio fayli yaratilmadi. Ehtimol ffmpeg o‘rnatilmagan yoki format mos kelmadi.');
      }
    } catch (error) {
      console.error('Batafsil xato:', error);
      await ctx.reply('❌ Yuklashda xatolik yuz berdi. Havola noto‘g‘ri yoki video o‘chirilgan.');
    } finally {
      setTimeout(() => {
        if (fs.existsSync(filePath)) {
          try { fs.unlinkSync(filePath); } catch (e) {}
        }
      }, 15000);
    }
  }
}