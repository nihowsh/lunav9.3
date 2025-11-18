const { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder } = require('discord.js');
const { Client: SelfbotClient } = require('discord.js-selfbot-v13');
const { Streamer, prepareStream, playStream, Utils } = require('@dank074/discord-video-stream');
const ytdlp = require('yt-dlp-exec');

let activeSelfbotStreamers = new Map();
let selfbotClient = null;

async function getVideoUrl(url) {
  try {
    const output = await ytdlp(url, {
      getUrl: true,
      format: 'best',
      noCheckCertificates: true,
      noCheckCertificate: true,
      preferFreeFormats: true,
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      referer: 'https://www.youtube.com/',
      extractorArgs: 'youtube:player_client=android,mweb'
    });

    return output.trim();
  } catch (error) {
    console.error('yt-dlp URL fetch error:', error);
    if (error.message.includes('Sign in') || error.message.includes('cookies') || error.message.includes('bot')) {
      throw new Error(`Video unavailable: The site requires authentication. Try a different video URL or site (PornHub, Xvideos, etc work better than YouTube).`);
    }
    throw new Error(`Failed to fetch video URL: ${error.message}`);
  }
}

async function getVideoMetadata(url) {
  try {
    const info = await ytdlp(url, {
      dumpSingleJson: true,
      noWarnings: true,
      format: 'best',
      noCheckCertificates: true,
      noCheckCertificate: true,
      preferFreeFormats: true,
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      referer: 'https://www.youtube.com/',
      extractorArgs: 'youtube:player_client=android,mweb'
    });

    return {
      title: info.title || 'Unknown',
      duration: info.duration || 0,
      uploader: info.uploader || 'Unknown',
      width: info.width || 1280,
      height: info.height || 720,
      is_live: info.is_live || false,
    };
  } catch (error) {
    if (error.message.includes('Sign in') || error.message.includes('cookies') || error.message.includes('bot')) {
      throw new Error(`Video unavailable: The site requires authentication. Try a different video URL or site (PornHub, Xvideos, etc work better than YouTube).`);
    }
    throw new Error(`Failed to fetch video info: ${error.message}`);
  }
}

async function streamVideoLoop(streamer, originalUrl, loop, guildId) {
  const streamData = activeSelfbotStreamers.get(guildId);
  if (!streamData) return;

  console.log(`🎥 Starting video stream loop for guild ${guildId}`);
  
  const playNext = async () => {
    const streamData = activeSelfbotStreamers.get(guildId);
    if (!streamData || streamData.stopping) {
      console.log('Stream stopped by user or cleanup');
      return;
    }

    const controller = new AbortController();
    streamData.controller = controller;

    try {
      console.log('📹 Refreshing video URL...');
      const freshVideoUrl = await getVideoUrl(originalUrl);
      console.log('✅ Got video URL, starting stream...');
      
      // Setup stream configuration
      const streamOpts = {
        width: 1280,
        height: 720,
        frameRate: 30,
        bitrateVideo: 3000,
        bitrateVideoMax: 4000,
        videoCodec: Utils.normalizeVideoCodec('H264'),
        hardwareAcceleratedDecoding: false,
        minimizeLatency: false,
        h26xPreset: 'ultrafast'
      };
      
      console.log('🔧 Preparing stream with ffmpeg...');
      const { command, output: ffmpegOutput } = prepareStream(freshVideoUrl, streamOpts, controller.signal);
      
      command.on('error', (err, stdout, stderr) => {
        if (!streamData.stopping && !controller.signal.aborted) {
          console.error('FFmpeg error:', err.message);
          if (stderr) console.error('FFmpeg stderr:', stderr);
        }
      });
      
      // Enable video and speaking status
      console.log('🎥 Enabling video status...');
      if (streamer.udp && streamer.udp.mediaConnection) {
        streamer.udp.mediaConnection.setVideoStatus(true);
        streamer.udp.mediaConnection.setSpeaking(true);
        console.log('✅ Video status enabled');
      }
      
      console.log('▶️ Starting playback...');
      await playStream(ffmpegOutput, streamer, undefined, controller.signal);
      console.log('✅ Video playback finished');
      
      // Clear controller
      streamData.controller = null;
      
      if (loop && activeSelfbotStreamers.has(guildId) && !streamData.stopping) {
        console.log('🔁 Looping video in 2 seconds...');
        const timerId = setTimeout(() => playNext(), 2000);
        streamData.loopTimer = timerId;
      } else {
        console.log('Stream completed (loop disabled or stopped)');
        cleanupStream(guildId);
      }
    } catch (error) {
      console.error('Stream playback error:', error);
      
      if (streamData.controller && !streamData.controller.signal.aborted) {
        streamData.controller.abort();
      }
      streamData.controller = null;
      
      const currentStreamData = activeSelfbotStreamers.get(guildId);
      if (loop && currentStreamData && !currentStreamData.stopping) {
        console.log('⚠️ Retrying in 5 seconds...');
        const timerId = setTimeout(() => playNext(), 5000);
        currentStreamData.loopTimer = timerId;
      } else {
        cleanupStream(guildId);
      }
    }
  };
  
  await playNext();
}

function cleanupStream(guildId) {
  const streamData = activeSelfbotStreamers.get(guildId);
  if (!streamData) return;

  console.log(`🧹 Cleaning up stream for guild ${guildId}`);
  streamData.stopping = true;

  if (streamData.loopTimer) {
    clearTimeout(streamData.loopTimer);
    streamData.loopTimer = null;
  }

  if (streamData.controller && !streamData.controller.signal.aborted) {
    streamData.controller.abort();
  }

  if (streamData.streamer) {
    try {
      streamData.streamer.stopStream();
      streamData.streamer.leaveVoice().catch(err => console.error('Error leaving voice:', err));
    } catch (err) {
      console.error('Error during streamer cleanup:', err);
    }
  }

  activeSelfbotStreamers.delete(guildId);
  console.log(`✅ Stream cleanup completed for guild ${guildId}`);
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('videostream')
    .setDescription('🔴 Stream VIDEO with audio on loop 24/7 (PornHub, YouTube, etc.)')
    .addSubcommand(subcommand =>
      subcommand
        .setName('start')
        .setDescription('Start 24/7 video streaming with audio')
        .addStringOption(option =>
          option
            .setName('url')
            .setDescription('Video URL (PornHub, YouTube, Xvideos, etc.)')
            .setRequired(true))
        .addStringOption(option =>
          option
            .setName('usertoken')
            .setDescription('Discord user token for the streaming account')
            .setRequired(true))
        .addChannelOption(option =>
          option
            .setName('channel')
            .setDescription('Voice channel to stream in (defaults to your current channel)')
            .setRequired(false))
        .addBooleanOption(option =>
          option
            .setName('loop')
            .setDescription('Loop the video continuously 24/7 (default: true)')
            .setRequired(false)))
    .addSubcommand(subcommand =>
      subcommand
        .setName('stop')
        .setDescription('Stop the current video stream'))
    .addSubcommand(subcommand =>
      subcommand
        .setName('status')
        .setDescription('Check current video streaming status'))
    .addSubcommand(subcommand =>
      subcommand
        .setName('setup')
        .setDescription('Show setup instructions for video streaming'))
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

  async execute(interaction) {
    const subcommand = interaction.options.getSubcommand();
    const guildId = interaction.guild.id;
    
    console.log(`\n🎬 ===== VIDEOSTREAM COMMAND RECEIVED =====`);
    console.log(`Subcommand: ${subcommand}`);
    console.log(`Guild: ${interaction.guild.name} (${guildId})`);
    console.log(`User: ${interaction.user.tag}`);

    if (subcommand === 'setup') {
      const setupEmbed = new EmbedBuilder()
        .setColor('#FF0000')
        .setTitle('🔴 Video Streaming Setup Guide')
        .setDescription('**CRITICAL:** Video streaming requires a DEDICATED Discord account.')
        .addFields(
          { 
            name: '⚠️ SEVERE SECURITY WARNING', 
            value: '**DO NOT use your personal Discord account for this feature!**\n\n' +
                   '• Selfbots violate Discord Terms of Service\n' +
                   '• Your account WILL be permanently banned\n' +
                   '• Create a NEW, DEDICATED account ONLY for streaming\n' +
                   '• NEVER share or expose your main account token\n' +
                   '• The token will be visible when you use the command - use in private channels only!', 
            inline: false 
          },
          {
            name: '📝 Setup Instructions',
            value: '**Steps to get started:**\n\n' +
                   '1. Create a **brand new Discord account** (dedicated streaming account)\n' +
                   '2. Add this account to your server\n' +
                   '3. Get the account\'s user token (see below)\n' +
                   '4. Use the token in the `/videostream start` command\n' +
                   '5. The streaming account will join voice and stream videos',
            inline: false
          },
          {
            name: '🔑 How to Get Token (Dedicated Account Only)',
            value: '1. Log into your **DEDICATED streaming account** in browser\n' +
                   '2. Press F12 (Developer Tools)\n' +
                   '3. Go to **Console** tab\n' +
                   '4. Paste this and press Enter:\n' +
                   '```js\n(webpackChunkdiscord_app.push([[\'\'],{},e=>{m=[];for(let c in e.c)m.push(e.c[c])}]),m).find(m=>m?.exports?.default?.getToken!==void 0).exports.default.getToken()\n```\n' +
                   '5. Copy the token shown\n' +
                   '6. Use it in the command parameter',
            inline: false
          },
          {
            name: '✅ Best Practices',
            value: '• Use a dedicated account created specifically for streaming\n' +
                   '• Use the command only in private channels (token is visible!)\n' +
                   '• Delete the command message after running it\n' +
                   '• Expect the streaming account to eventually be banned by Discord\n' +
                   '• Have multiple backup accounts ready',
            inline: false
          },
          {
            name: '🎯 Usage',
            value: '`/videostream start <url> <usertoken> [channel] [loop]` - Start streaming\n' +
                   '`/videostream stop` - Stop streaming\n' +
                   '`/videostream status` - Check stream status',
            inline: false
          }
        )
        .setFooter({ text: 'Use this feature at your own risk • Not recommended for production' });

      return interaction.reply({ embeds: [setupEmbed], ephemeral: true });
    }

    if (subcommand === 'start') {
      console.log('🟢 Start subcommand initiated');
      await interaction.deferReply({ ephemeral: true });

      const url = interaction.options.getString('url');
      const userToken = interaction.options.getString('usertoken');
      const targetChannel = interaction.options.getChannel('channel');
      const loop = interaction.options.getBoolean('loop') ?? true;
      
      console.log(`📹 Video URL: ${url.substring(0, 50)}...`);
      console.log(`🔁 Loop enabled: ${loop}`);

      let voiceChannel;
      if (targetChannel) {
        voiceChannel = targetChannel;
      } else {
        const member = await interaction.guild.members.fetch(interaction.user.id);
        voiceChannel = member.voice.channel;
      }

      if (!voiceChannel) {
        return interaction.editReply('❌ You need to be in a voice channel or specify one!');
      }

      if (activeSelfbotStreamers.has(guildId)) {
        return interaction.editReply('❌ A video stream is already active in this server. Use `/videostream stop` first.');
      }

      await interaction.editReply('🔄 Fetching video and preparing stream... This may take 30-60 seconds...');

      try {
        const metadata = await getVideoMetadata(url);
        
        await interaction.editReply(`📹 **Preparing Video Stream:**\n🎬 ${metadata.title}\n⏱️ Duration: ${Math.floor(metadata.duration / 60)}:${String(Math.floor(metadata.duration % 60)).padStart(2, '0')}\n${metadata.is_live ? '🔴 LIVE Stream' : '🎥 On-demand video'}\n🔄 Initializing streaming account...`);

        if (selfbotClient && selfbotClient.isReady()) {
          console.log('🔄 Destroying existing selfbot client to use new token...');
          try {
            await selfbotClient.destroy();
          } catch (err) {
            console.error('Error destroying old client:', err);
          }
        }
        
        selfbotClient = new SelfbotClient({
          checkUpdate: false,
          ws: {
            properties: {
              browser: 'Discord Client'
            }
          },
          captchaService: 'custom',
          captchaSolver: () => {}
        });
        
        // CRITICAL: Wait for the client's 'ready' event before creating Streamer
        // This initializes all voice gateway handlers that Streamer needs
        const readyPromise = new Promise((resolve, reject) => {
          const timeout = setTimeout(() => {
            reject(new Error('Client ready event timeout after 30 seconds'));
          }, 30000);
          
          selfbotClient.once('ready', () => {
            clearTimeout(timeout);
            console.log('✅ Selfbot client ready event fired - voice handlers initialized');
            resolve();
          });
        });
        
        console.log('🔐 Logging in streaming account with provided token...');
        await selfbotClient.login(userToken);
        console.log('⏳ Waiting for client ready event (max 30s)...');
        
        await readyPromise;
        console.log('✅ Streaming account fully ready with voice gateway handlers');

        console.log('🎮 Creating Streamer instance...');
        const streamer = new Streamer(selfbotClient);
        console.log('✅ Streamer instance created');
        
        await interaction.editReply('🔄 Joining voice channel...');
        console.log(`🔊 Attempting to join voice - Guild: ${guildId}, Channel: ${voiceChannel.id}`);
        
        // Hook voice events from selfbot client to forward to streamer
        console.log('🔌 Setting up voice event handlers...');
        const voiceStateHandler = (oldState, newState) => {
          if (newState.guild?.id === guildId) {
            console.log('📡 VOICE_STATE_UPDATE received');
          }
        };
        
        const voiceServerHandler = (update) => {
          if (update.guild_id === guildId) {
            console.log('📡 VOICE_SERVER_UPDATE received, forwarding to streamer');
            if (streamer.setServerUpdate) {
              streamer.setServerUpdate(update);
            }
          }
        };
        
        selfbotClient.on('voiceStateUpdate', voiceStateHandler);
        selfbotClient.ws.on('VOICE_SERVER_UPDATE', voiceServerHandler);
        
        try {
          // Fire and forget - don't await the broken promise
          streamer.joinVoice(guildId, voiceChannel.id).catch(err => {
            console.log('joinVoice promise rejected (expected):', err.message);
          });
          
          // Poll for actual UDP connection readiness
          console.log('⏳ Polling for UDP connection readiness...');
          const startTime = Date.now();
          const maxWait = 20000; // 20 seconds
          
          while (Date.now() - startTime < maxWait) {
            const conn = streamer.connections?.get(guildId);
            const iceState = conn?.udp?.mediaConnection?.iceConnectionState;
            
            console.log(`Connection check - guild conn: ${!!conn}, udp: ${!!conn?.udp}, ice: ${iceState}`);
            
            if (iceState === 'connected' || iceState === 'completed') {
              console.log('✅ UDP connection established!');
              break;
            }
            await new Promise(resolve => setTimeout(resolve, 1000));
          }
          
          const conn = streamer.connections?.get(guildId);
          const iceState = conn?.udp?.mediaConnection?.iceConnectionState;
          
          if (iceState !== 'connected' && iceState !== 'completed') {
            throw new Error(`Voice connection failed - ICE state: ${iceState || 'unknown'}`);
          }
          
          console.log('✅ Voice connection ready, waiting for stabilization...');
          await new Promise(resolve => setTimeout(resolve, 1000));
          
          // CRITICAL: Signal video to Discord BEFORE streaming
          console.log('📡 Signaling video to Discord...');
          await streamer.signalVideo(guildId, voiceChannel.id, true);
          console.log('✅ Video signal sent');
        } finally {
          // Clean up event handlers
          selfbotClient.off('voiceStateUpdate', voiceStateHandler);
          selfbotClient.ws.off('VOICE_SERVER_UPDATE', voiceServerHandler);
        }
        
        await interaction.editReply('🔄 Starting video stream...');
        console.log('📹 Setting up stream data...');
        
        activeSelfbotStreamers.set(guildId, {
          streamer,
          voiceChannel,
          loop,
          startedAt: Date.now(),
          metadata,
          originalUrl: url,
          stopping: false,
          loopTimer: null,
          controller: null,
        });
        console.log('✅ Stream data configured');

        console.log('🔄 Starting video stream loop...');
        streamVideoLoop(streamer, url, loop, guildId).catch(err => {
          console.error('Stream loop fatal error:', err);
          cleanupStream(guildId);
        });
        console.log('✅ Video stream loop initiated');

        const embed = new EmbedBuilder()
          .setColor('#FF0000')
          .setTitle('✅ Video Stream Started!')
          .setDescription(`**${metadata.title}**\n\n⚠️ **SECURITY REMINDER:** Delete your command message immediately to protect your token!`)
          .addFields(
            { name: '📺 Channel', value: voiceChannel.name, inline: true },
            { name: '🔁 Loop', value: loop ? 'Enabled (24/7)' : 'Disabled', inline: true },
            { name: '⏱️ Duration', value: `${Math.floor(metadata.duration / 60)}:${String(Math.floor(metadata.duration % 60)).padStart(2, '0')}`, inline: true },
            { name: '🎥 Resolution', value: `${metadata.width}x${metadata.height}`, inline: true },
            { name: '👤 Uploader', value: metadata.uploader, inline: true },
            { name: '🎵 Status', value: metadata.is_live ? '🔴 LIVE' : '▶️ Playing', inline: true }
          )
          .setFooter({ text: 'Use /videostream stop to end the stream • URLs refresh automatically for 24/7 playback' })
          .setTimestamp();

        await interaction.editReply({ content: '', embeds: [embed] });

      } catch (error) {
        console.error('Video stream error:', error);
        
        cleanupStream(guildId);
        
        const errorMessage = error.message.includes('Incorrect token') || error.message.includes('Unauthorized')
          ? `❌ Invalid streaming account token! The user token you provided is invalid or expired.\n\n⚠️ **Security Reminder:** Delete your command message immediately to protect your token!\n\nUse \`/videostream setup\` for instructions on how to get a valid token.`
          : `❌ Failed to start video stream: ${error.message}`;
        
        return interaction.editReply(errorMessage);
      }

    } else if (subcommand === 'stop') {
      if (!activeSelfbotStreamers.has(guildId)) {
        return interaction.reply({ content: '❌ No active video stream in this server.', ephemeral: true });
      }

      cleanupStream(guildId);

      return interaction.reply('✅ Video stream stopped, all resources cleaned up.');

    } else if (subcommand === 'status') {
      if (!activeSelfbotStreamers.has(guildId)) {
        return interaction.reply({ content: '❌ No active video stream in this server.', ephemeral: true });
      }

      const stream = activeSelfbotStreamers.get(guildId);
      const uptime = Math.floor((Date.now() - stream.startedAt) / 1000);
      const hours = Math.floor(uptime / 3600);
      const minutes = Math.floor((uptime % 3600) / 60);
      const seconds = uptime % 60;

      const embed = new EmbedBuilder()
        .setColor('#0099FF')
        .setTitle('📊 Video Stream Status')
        .setDescription(`**${stream.metadata.title}**`)
        .addFields(
          { name: '📺 Channel', value: stream.voiceChannel.name, inline: true },
          { name: '🔁 Loop', value: stream.loop ? 'Enabled (24/7)' : 'Disabled', inline: true },
          { name: '⏱️ Uptime', value: `${hours}h ${minutes}m ${seconds}s`, inline: true },
          { name: '👤 Uploader', value: stream.metadata.uploader, inline: true },
          { name: '🎥 Resolution', value: `${stream.metadata.width}x${stream.metadata.height}`, inline: true },
          { name: '🎵 Status', value: stream.metadata.is_live ? '🔴 LIVE' : '▶️ Playing', inline: true }
        )
        .setFooter({ text: `Streaming from: ${stream.originalUrl}` })
        .setTimestamp();

      return interaction.reply({ embeds: [embed], ephemeral: true });
    }
  },
};
