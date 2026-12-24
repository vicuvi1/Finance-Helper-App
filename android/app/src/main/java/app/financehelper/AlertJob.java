package app.financehelper;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import org.json.JSONArray;

/**
 * About once an hour (when there's internet): asks your server what's worth knowing (a bill due
 * tomorrow, a budget at 80%, money running low) and shows each one once as a phone notification.
 * Also sends payments waiting from when the phone was offline. Off: the web app's phone sheet.
 */
public class AlertJob extends JobService {
  static final int ID = 4401;

  static void schedule(Context ctx) {
    JobScheduler js = ctx.getSystemService(JobScheduler.class);
    if (js == null) return;
    if (!new Store(ctx).alertsOn()) { js.cancel(ID); return; }
    for (JobInfo j : js.getAllPendingJobs()) if (j.getId() == ID) return; // already planned
    js.schedule(new JobInfo.Builder(ID, new ComponentName(ctx, AlertJob.class))
      .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
      .setPeriodic(60 * 60 * 1000L)
      .setPersisted(true)
      .build());
  }

  @Override
  public boolean onStartJob(JobParameters params) {
    new Thread(() -> {
      try {
        BankListener.wake(this);
        if (!SendJob.work(this)) SendJob.plan(this);
        Ask.remind(this, System.currentTimeMillis(), java.util.Calendar.getInstance().get(java.util.Calendar.HOUR_OF_DAY));
        Store s = new Store(this);
        boolean quiet = Quiet.now(s);
        if (!quiet) UpdateCheck.run(this, false);
        Capture.refreshPad(this); // so the number pad opens with today's choices, also offline
        String line = Capture.safeLine(this);
        if (line != null) Widget.fromLine(this, line);
        JSONArray list = s.alertsOn() ? Capture.alerts(this) : null;
        if (list != null) Alerts.show(this, list, System.currentTimeMillis(), quiet);
      } catch (Exception ignored) {
        // Next hour.
      } finally {
        jobFinished(params, false);
      }
    }).start();
    return true;
  }

  @Override public boolean onStopJob(JobParameters params) { return true; }
}
