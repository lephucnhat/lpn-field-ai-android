package vn.lephucnhat.fieldai;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * Capacitor Bridge Plugin: JavaScript <-> Android Native ForegroundGpsService.
 */
@CapacitorPlugin(
    name = "ForegroundGps",
    permissions = {
        @Permission(
            alias = "location",
            strings = {
                Manifest.permission.ACCESS_FINE_LOCATION,
                Manifest.permission.ACCESS_COARSE_LOCATION
            }
        ),
        @Permission(
            alias = "notifications",
            strings = { "android.permission.POST_NOTIFICATIONS" }
        )
    }
)
public class ForegroundGpsPlugin extends Plugin {
    private static final int REQ_NOTIF_CODE = 1102;

    @PluginMethod
    public void start(PluginCall call) {
        boolean hasFine = ContextCompat.checkSelfPermission(
            getContext(), Manifest.permission.ACCESS_FINE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED;
        boolean hasCoarse = ContextCompat.checkSelfPermission(
            getContext(), Manifest.permission.ACCESS_COARSE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED;

        if (!hasFine && !hasCoarse) {
            requestPermissionForAlias("location", call, "locationPermsCallback");
            return;
        }
        launchService(call);
    }

    @PermissionCallback
    private void locationPermsCallback(PluginCall call) {
        if (getPermissionState("location") == PermissionState.GRANTED) {
            launchService(call);
        } else {
            JSObject ret = new JSObject();
            ret.put("active", false);
            ret.put("platform", "android");
            ret.put("error", "LOCATION_PERMISSION_DENIED");
            call.resolve(ret);
        }
    }

    private void launchService(PluginCall call) {
        // Opportunistically request POST_NOTIFICATIONS on Android 13+ without blocking GPS start.
        if (Build.VERSION.SDK_INT >= 33 && getActivity() != null) {
            boolean hasNotif = ContextCompat.checkSelfPermission(
                getContext(), "android.permission.POST_NOTIFICATIONS"
            ) == PackageManager.PERMISSION_GRANTED;
            if (!hasNotif) {
                try {
                    ActivityCompat.requestPermissions(
                        getActivity(),
                        new String[]{"android.permission.POST_NOTIFICATIONS"},
                        REQ_NOTIF_CODE
                    );
                } catch (Exception ignored) {}
            }
        }

        Intent intent = new Intent(getContext(), ForegroundGpsService.class);
        String title = call.getString("title", "LPN Field AI đang ghi vết GPS");
        String text = call.getString("text", "Đang bảo vệ tuyến khảo sát rừng (tắt màn hình vẫn ghi)");
        intent.putExtra(ForegroundGpsService.EXTRA_TITLE, title);
        intent.putExtra(ForegroundGpsService.EXTRA_TEXT, text);

        try {
            ContextCompat.startForegroundService(getContext(), intent);
            JSObject ret = new JSObject();
            ret.put("active", true);
            ret.put("platform", "android");
            ret.put("sdkInt", Build.VERSION.SDK_INT);
            call.resolve(ret);
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("active", false);
            ret.put("platform", "android");
            ret.put("error", e.getMessage());
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        try {
            Intent stopIntent = new Intent(getContext(), ForegroundGpsService.class);
            stopIntent.setAction(ForegroundGpsService.ACTION_STOP);
            getContext().stopService(stopIntent);
        } catch (Exception ignored) {}
        JSObject ret = new JSObject();
        ret.put("active", false);
        call.resolve(ret);
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("active", ForegroundGpsService.isRunning());
        ret.put("platform", "android");
        ret.put("sdkInt", Build.VERSION.SDK_INT);
        call.resolve(ret);
    }
}
