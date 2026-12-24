package vn.lephucnhat.fieldai;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ForegroundGpsPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
