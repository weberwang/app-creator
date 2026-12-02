import { YoutubePlayablesChannel as SharedYoutubePlayablesChannel } from '../../youtube-playables-channel';
import type { YoutubePlayablesCapabilities } from './channel-capabilities';

/** Three.js 的 YouTube Playables SDK 渠道实现。 */
export class YoutubePlayablesChannel extends SharedYoutubePlayablesChannel implements YoutubePlayablesCapabilities {}
