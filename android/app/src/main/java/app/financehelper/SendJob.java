package app.financehelper;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;

/**
 * Sends what waits on the phone as soon as there's internet, whether phone alerts are on or not.
 * Planned only when something waits; Android tries again (30 s, 1 min, 2 min…) until it's sent.
 */
public class SendJob extends JobService {
  static final int ID = 4402;

  static void plan(Context ctx) {
    try {
      if (new Store(ctx).capture().isEmpty()) return; // sent when the phone gets its link
      JobScheduler js = ctx.getSystemService(JobScheduler.class);
      if (js == null) return;
      for (JobInfo j : js.getAllPendingJobs()) if (j.getId() == ID) return; // already planned
      js.schedule(new JobInfo.Builder(ID, new ComponentName(ctx, SendJob.class))
        .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
        .setBackoffCriteria(30000, JobInfo.BACKOFF_POLICY_EXPONENTIAL)
        .setPersisted(true)
        .build());
    } catch (Throwable ignored) {
      // The hourly check and opening the app send it too.
    }
  }

  /** Everything that waits for internet. True when nothing does any more. */
  static boolean work(Context ctx) {
    boolean sent = Capture.drain(ctx);
    return Ask.refresh(ctx) && sent;
  }

  @Override
  public boolean onStartJob(JobParameters params) {
    new Thread(() -> {
      boolean done = false;
      try { done = work(this); } catch (Throwable ignored) { /* tried again */ }
      jobFinished(params, !done);
    }).start();
    return true;
  }

  @Override public boolean onStopJob(JobParameters params) { return true; }
}
