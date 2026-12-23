import { DEFAULT_SPACE, type Space } from '../src/core/types/space';
import type { EmotionKey } from '../src/core/types';

export const prompt='今日、ふと足を止めたものは？';
export const room:Space={...DEFAULT_SPACE,participationMode:'guest_only',name:'今日の発見',
  welcomeMessage:prompt+'\n言葉にならなければ、気持ちだけでも。\n仮名と投稿はこの場のみんなに見えます。'};
export type Row={id:string,authorName:string,message:string,emotion?:EmotionKey,createdAt:string,bubbleColor?:string,likeCount:number,mine:boolean,liked:boolean,positionX?:number,positionY?:number};
export type Snapshot={rev:number,posts:Row[],invitation?:string,lan?:boolean};
export type Action={op:'read'}|{op:'post',authorName:string,message:string,emotion?:EmotionKey,bubbleColor?:string,nonce:string,positionX?:number,positionY?:number}|{op:'remove'|'like',id:string};
export type RoomTransport = (action: Action) => Promise<Snapshot>;
