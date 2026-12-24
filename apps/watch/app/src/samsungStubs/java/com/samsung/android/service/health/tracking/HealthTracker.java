package com.samsung.android.service.health.tracking;

import com.samsung.android.service.health.tracking.data.DataPoint;
import java.util.List;

public class HealthTracker {
    public enum TrackerError {
        PERMISSION_ERROR,
        SDK_POLICY_ERROR
    }

    public interface TrackerEventListener {
        void onDataReceived(List<DataPoint> data);

        void onError(TrackerError error);

        void onFlushCompleted();
    }

    public boolean flush() {
        throw new UnsupportedOperationException();
    }

    public void setEventListener(TrackerEventListener listener) {
        throw new UnsupportedOperationException();
    }

    public void unsetEventListener() {
        throw new UnsupportedOperationException();
    }
}
