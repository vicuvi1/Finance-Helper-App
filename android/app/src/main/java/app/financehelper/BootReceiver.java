package app.financehelper;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** After the phone restarts or the app is updated: the hourly check, the unanswered questions and anything not sent yet. */
public class BootReceiver extends BroadcastReceiver {
  @Override
  public void onReceive(Context ctx, Intent i) {
    if (!Intent.ACTION_BOOT_COMPLETED.equals(i.getAction()) && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(i.getAction())) return;
    AlertJob.schedule(ctx);
    BankListener.wake(ctx);
    Ask.showAgain(ctx);
    SendJob.plan(ctx);
  }
}
