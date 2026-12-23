import { DEFAULT_POST_FIELD_SETTINGS } from '../src/core/types/settings';
import '../src/index.css';
import '../src/core/ui/motion.css';
import { isSupabaseConfigured } from '../src/core/supabase';
import { loadSpaceSettings, saveSpaceSettings } from '../src/core/utils/settingsStorage';
import { room } from './room';
export function configureTrial(){
  if (isSupabaseConfigured) throw new Error('体験会ビルドにデータベースは不要です');
  const settings=loadSpaceSettings(room.id,room.name);
  settings.postFields={...DEFAULT_POST_FIELD_SETTINGS,
    bubbleColor:{enabled:false,required:false},photo:{enabled:false,required:false},tags:{enabled:false,required:false},
    bubbleShape:{enabled:false,required:false},numberPost:{enabled:false,required:false},
  };
  settings.features={...settings.features,photoPost:false,likesEnabled:true};
  saveSpaceSettings(settings);
}
