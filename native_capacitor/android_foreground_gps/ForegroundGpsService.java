package vn.lephucnhat.fieldai;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;

import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

/**
 * LPN Field AI V11 — Foreground GPS Service (Android 8–15 / API 26–35)
 * Giữ GPS hoạt động liên tục 8–10+ giờ ngay cả khi tắt hẳn phím nguồn bỏ túi đi rừng.
 */
public class ForegroundGpsService extends Service {
    public static final String ACTION_STOP = "vn.lephucnhat.fieldai.ACTION_STOP";
    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_TEXT = "text";

    private static final String CHANNEL_ID = "lpn_field_gps_channel";
    private static final int NOTIFICATION_ID = 1101;
    private static final long MAX_WAKELOCK_MS = 10L * 60L * 60L * 1000L; // 10 giờ
    private static volatile boolean running = false;

    private PowerManager.WakeLock wakeLock;
    private LocationManager locationManager;
    private LocationListener gpsKeepAliveListener;

    public static boolean isRunning() {
        return running;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        createChannel();
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        if (pm != null) {
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "LPNFieldAI::GpsWakeLock");
            wakeLock.setReferenceCounted(false);
            wakeLock.acquire(MAX_WAKELOCK_MS);
        }
        startGpsKeepAlive();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            running = false;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE);
            } else {
                stopForeground(true);
            }
            stopSelf();
            return START_NOT_STICKY;
        }

        String title = (intent != null && intent.getStringExtra(EXTRA_TITLE) != null)
            ? intent.getStringExtra(EXTRA_TITLE)
            : "LPN Field AI đang ghi vết GPS";
        String text = (intent != null && intent.getStringExtra(EXTRA_TEXT) != null)
            ? intent.getStringExtra(EXTRA_TEXT)
            : "Đang bảo vệ tuyến khảo sát rừng (tắt màn hình vẫn ghi)";

        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent pendingIntent = PendingIntent.getActivity(this, 0, openIntent, piFlags);

        int smallIcon = getApplicationInfo().icon != 0
            ? getApplicationInfo().icon
            : android.R.drawable.ic_menu_mylocation;

        Notification notification = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle(title)
            .setContentText(text)
            .setSmallIcon(smallIcon)
            .setContentIntent(pendingIntent)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .build();

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
                );
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
            running = true;
        } catch (RuntimeException e) {
            running = false;
            stopSelf();
            return START_NOT_STICKY;
        }

        return START_STICKY;
    }

    private void startGpsKeepAlive() {
        if (ContextCompat.checkSelfPermission(this, android.Manifest.permission.ACCESS_FINE_LOCATION)
                != PackageManager.PERMISSION_GRANTED) {
            return;
        }
        locationManager = (LocationManager) getSystemService(LOCATION_SERVICE);
        if (locationManager == null) {
            return;
        }
        gpsKeepAliveListener = new LocationListener() {
            @Override
            public void onLocationChanged(Location location) {
                // Keep-alive receiver so Doze/OS maintains active GPS chipset while screen is off.
            }

            @Override
            public void onStatusChanged(String provider, int status, Bundle extras) {}

            @Override
            public void onProviderEnabled(String provider) {}

            @Override
            public void onProviderDisabled(String provider) {}
        };
        try {
            if (locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                locationManager.requestLocationUpdates(
                    LocationManager.GPS_PROVIDER,
                    4000L,
                    1.5f,
                    gpsKeepAliveListener,
                    Looper.getMainLooper()
                );
            }
        } catch (SecurityException | IllegalArgumentException ignored) {
            // Gracefully continue if provider unavailable or permission revoked.
        }
    }

    @Override
    public void onDestroy() {
        running = false;
        if (locationManager != null && gpsKeepAliveListener != null) {
            try {
                locationManager.removeUpdates(gpsKeepAliveListener);
            } catch (SecurityException ignored) {}
            gpsKeepAliveListener = null;
        }
        if (wakeLock != null && wakeLock.isHeld()) {
            try {
                wakeLock.release();
            } catch (RuntimeException ignored) {}
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(
                CHANNEL_ID,
                "LPN Field AI GPS Tracking",
                NotificationManager.IMPORTANCE_LOW
            );
            ch.setDescription("Giữ dịch vụ GPS hoạt động khi tắt màn hình đi rừng");
            ch.setShowBadge(false);
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) {
                nm.createNotificationChannel(ch);
            }
        }
    }
}
