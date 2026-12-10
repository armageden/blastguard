import CopilotConsole from '@/components/copilot-console';
import { DemoNav } from '../page';

export default function CopilotSandbox() {
  return (
    <div className="w-full">
      <div className="max-w-7xl mx-auto px-6 pt-8">
        <DemoNav active="copilot" />
      </div>
      <div className="-mt-2">
        <CopilotConsole mode="anon" />
      </div>
    </div>
  );
}
