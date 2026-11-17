package cn.qinghe.campus;

import cn.qinghe.campus.business.BusinessDataset;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class BusinessDatasetTest {
    @Test void exampleRequiresExplicitOptIn(){assertThrows(IllegalArgumentException.class,()->new BusinessDataset(new ObjectMapper(),"example",false));}
    @Test void unknownModeDoesNotSilentlyFallback(){assertThrows(IllegalArgumentException.class,()->new BusinessDataset(new ObjectMapper(),"unknown",true));}
    @Test void realDatasetHasNoInventedStationCoordinates() throws Exception {
        var data=new BusinessDataset(new ObjectMapper(),"real",false);assertFalse(data.example);assertTrue(data.graph.nodes.size()>300);
        var stations=data.initialPois.stream().filter(p->p.get("id").toString().matches("EU-(CN|JD|SF)|EXT-.*")).toList();assertEquals(5,stations.size());
        for(var p:stations){assertNull(p.get("longitude"));assertNull(p.get("latitude"));assertEquals(false,p.get("routing_enabled"));}
    }
}
